//! What happens when the window's program panics: the panic is written to `crash-<unix time>.log` in the crash folder
//! (`dir`: `~/Library/Logs/Spaces`, or `<SPACES_HOME>/logs` for a scratch home) with its backtrace, and the installed
//! app opens again where it was, as if it had blinked. A brain that ends on its own (a crash, a signal, a heap that ran
//! out) leaves `crash-<unix time>-brain.log` there too (`brain_stopped`), unless it wrote one itself just before.
//!
//! These logs stay on the computer as they are, paths and all. The brain turns each into a report with nothing
//! personal in it, and sends those only when the person said yes (`brain/src/crash-reports.ts`).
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

/// Where crash logs are written and read: a scratch home's own `logs` folder, else the installed app's logs. The brain
/// is told it (`SPACES_CRASH_DIR`, `brain.rs`), so a scratch window never writes into the person's logs.
pub fn dir() -> Option<PathBuf> {
    match std::env::var_os("SPACES_HOME") {
        Some(home) => Some(PathBuf::from(home).join("logs")),
        None => crate::paths::logs(),
    }
}

/// How recently the brain must have written its own crash log for its end not to get a second one.
const BRAIN_WROTE: std::time::Duration = std::time::Duration::from_secs(15);

/// Writes `crash-<t>-brain.log` for a brain that ended by itself with `status`, unless the brain wrote one for this
/// end already (it does for an error it can still catch: `brain/src/crash-reports.ts`). One that ran out of memory
/// or was killed cannot, and this is all there is of it.
pub fn brain_stopped(status: &str) {
    let Some(dir) = dir() else { return };
    let recent = std::fs::read_dir(&dir).into_iter().flatten().flatten().any(|entry| {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        name.starts_with("crash-")
            && name.ends_with("-brain.log")
            && entry.metadata().and_then(|meta| meta.modified()).ok().and_then(|at| at.elapsed().ok()).is_some_and(|age| age < BRAIN_WROTE)
    });
    if recent {
        return;
    }
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |t| t.as_secs());
    let report = format!("Spaces {} brain stopped at {at} (unix)\nthe brain stopped ({status})\n", env!("CARGO_PKG_VERSION"));
    let _ = std::fs::create_dir_all(&dir).and_then(|()| std::fs::write(dir.join(format!("crash-{at}-brain.log")), report));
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
        let written = dir().and_then(|dir| {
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

/// Opens this app again once this program has ended (`again`); this one is about to end.
fn reopen() {
    if let Err(error) = again() {
        eprintln!("spaces: could not open the app again: {error}");
    }
}

/// Starts this app again once this program has ended, from a small process of its own: the bundle as the Dock would
/// open it, or the program itself when there is no bundle (Windows, Linux, a build in `target/`). It waits for this
/// program's pid to end, at most 30 s, because the new one takes the home only once this one let it go
/// (`home_lock.rs`): opened at once from a panic, while the crashed process was still alive (macOS holds it while
/// ReportCrash writes its report), the new one found the home taken and ended without a window; a second's sleep
/// (`kernel::restart`) was a guess of the same, and `open` without `-n` brought the quitting one forward instead.
pub fn again() -> std::io::Result<std::process::Child> {
    let exe = std::env::current_exe()?;
    let pid = std::process::id().to_string();
    #[cfg(windows)]
    {
        let script = "Wait-Process -Id $args[1] -Timeout 30 -ErrorAction SilentlyContinue; Start-Process -FilePath $args[0]";
        let mut command = std::process::Command::new("powershell.exe");
        command.args(["-NoProfile", "-WindowStyle", "Hidden", "-Command", script]).arg(&exe).arg(&pid);
        std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
        command.spawn()
    }
    #[cfg(not(windows))]
    {
        let wait = "i=0; while kill -0 \"$1\" 2>/dev/null && [ $i -lt 150 ]; do sleep 0.2; i=$((i+1)); done; ";
        let bundle = exe
            .canonicalize()
            .ok()
            .and_then(|exe| exe.ancestors().nth(3).map(PathBuf::from))
            .filter(|_| cfg!(target_vendor = "apple"))
            .filter(|bundle| bundle.extension().is_some_and(|extension| extension == "app"));
        match bundle {
            Some(bundle) => std::process::Command::new("/bin/sh").arg("-c").arg(format!("{wait}exec /usr/bin/open -n \"$0\"")).arg(bundle).arg(&pid).spawn(),
            None => std::process::Command::new("/bin/sh").arg("-c").arg(format!("{wait}exec \"$0\"")).arg(exe).arg(&pid).spawn(),
        }
    }
}
