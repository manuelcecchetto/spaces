//! What happens when the window's program panics: the panic is written to `~/Library/Logs/Spaces/crash-*.log`
//! with its backtrace, and the installed app opens again where it was, as if it had blinked.
//!
//! A panic on the window's thread ends the program: GPUI draws from callbacks of the system, which a panic cannot
//! unwind through. Without this the window was simply gone, with no report from the system and no trace of why
//! (2026-11-16, "must call prepaint before paint" while moving over a mail list). It is opened again only when it ran
//! for a while first, so a panic at start cannot open and close it in a loop; a scratch home or a build that is not
//! the installed app is not opened again.

use std::{
    io::Write as _,
    path::PathBuf,
    sync::OnceLock,
    time::{Instant, SystemTime, UNIX_EPOCH},
};

/// How long the program must have run before a panic opens it again.
const SETTLED: std::time::Duration = std::time::Duration::from_secs(20);

static STARTED: OnceLock<Instant> = OnceLock::new();

fn logs() -> Option<PathBuf> {
    crate::paths::logs()
}

/// Installs the hook. Call once, first thing in `main`.
pub fn install() {
    STARTED.get_or_init(Instant::now);
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        previous(info);
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("unnamed").to_owned();
        let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_secs());
        let report = format!(
            "Spaces {} panicked on thread {name} at {at} (unix)\n{info}\n\n{}\n",
            env!("CARGO_PKG_VERSION"),
            std::backtrace::Backtrace::force_capture(),
        );
        let written = logs().and_then(|dir| {
            std::fs::create_dir_all(&dir).ok()?;
            let path = dir.join(format!("crash-{at}.log"));
            std::fs::File::create(&path).ok()?.write_all(report.as_bytes()).ok()?;
            Some(path)
        });
        if let Some(path) = &written {
            eprintln!("spaces: the panic is written to {}", path.display());
        }
        if name == "main" && reopens() {
            reopen();
        }
    }));
}

/// Whether a panic now opens the app again: the installed app on the person's home, after it settled.
fn reopens() -> bool {
    std::env::var_os("SPACES_HOME").is_none()
        && crate::brain::resources().is_some()
        && STARTED.get().is_some_and(|started| started.elapsed() >= SETTLED)
}

/// Opens the bundle this program runs from as a new instance; this one is about to end. On Windows and Linux the
/// program itself is started again.
#[cfg(not(target_vendor = "apple"))]
fn reopen() {
    if let Ok(exe) = std::env::current_exe() {
        let _ = std::process::Command::new(exe).spawn();
    }
}

#[cfg(target_vendor = "apple")]
fn reopen() {
    let Some(bundle) = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.canonicalize().ok())
        .and_then(|exe| exe.ancestors().nth(3).map(PathBuf::from))
        .filter(|bundle| bundle.extension().is_some_and(|extension| extension == "app"))
    else {
        return;
    };
    let _ = std::process::Command::new("/usr/bin/open").arg("-n").arg(&bundle).spawn();
}
