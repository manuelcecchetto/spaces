//! Where the app keeps what it writes, by the conventions of the system it runs on: on a Mac its state in
//! `~/Library/Application Support/<name>` and its logs in `~/Library/Logs/<name>`; on Windows both under
//! `%LOCALAPPDATA%\<name>` (state) and `%LOCALAPPDATA%\<name>\Logs`; on Linux, as the XDG base directories say,
//! `$XDG_DATA_HOME/<name>` (`~/.local/share/<name>`) and `$XDG_STATE_HOME/<name>/logs` (`~/.local/state/…`). The brain
//! follows the same rule (`brain/src/system.ts`).

use std::path::PathBuf;

/// The folder a home named `name` ("Spaces", "Spaces-dev") lives in.
pub fn support(name: &str) -> PathBuf {
    if cfg!(windows) {
        local_app_data().join(name)
    } else if LINUX {
        xdg("XDG_DATA_HOME", ".local/share").join(name)
    } else {
        user().join("Library").join("Application Support").join(name)
    }
}

/// Linux (and any other Unix that is not Apple's): its folders are the XDG base directories, its file manager and
/// browser are reached through `xdg-open` and D-Bus.
pub const LINUX: bool = cfg!(all(unix, not(target_vendor = "apple")));

/// An XDG base directory: the variable when it holds an absolute path, else its default under the home.
fn xdg(variable: &str, default: &str) -> PathBuf {
    std::env::var_os(variable).map(PathBuf::from).filter(|path| path.is_absolute()).unwrap_or_else(|| user().join(default))
}

/// The installed app's logs: the brain's, the panics', the commands'.
pub fn logs() -> Option<PathBuf> {
    if cfg!(windows) {
        let base = std::env::var_os("LOCALAPPDATA")?;
        return Some(PathBuf::from(base).join("Spaces").join("Logs"));
    }
    if LINUX {
        std::env::var_os("HOME")?;
        return Some(xdg("XDG_STATE_HOME", ".local/state").join("Spaces").join("logs"));
    }
    Some(PathBuf::from(std::env::var_os("HOME")?).join("Library").join("Logs").join("Spaces"))
}

/// The person's Downloads on this computer.
pub fn downloads() -> PathBuf {
    // A phone's app has no Downloads anyone sees: its Documents are its folder in Files ("On My iPhone › Spaces",
    // `UIFileSharingEnabled` in ios/Info.plist).
    if cfg!(target_os = "ios") {
        return user().join("Documents");
    }
    user().join("Downloads")
}

fn user() -> PathBuf {
    std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from).unwrap_or_default()
}

fn local_app_data() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(|| user().join("AppData").join("Local"))
}

/// Shows a file in the system's file manager (Finder, Explorer), selected.
pub fn reveal(path: &std::path::Path) {
    let spawned = if cfg!(windows) {
        let mut select = std::ffi::OsString::from("/select,");
        select.push(path);
        std::process::Command::new("explorer.exe").arg(select).spawn()
    } else if LINUX {
        // The file manager's own "show this item" (Dolphin, Nautilus and the others answer it), else its folder.
        let uri = format!("file://{}", path.display());
        let shown = std::process::Command::new("gdbus")
            .args(["call", "--session", "--dest", "org.freedesktop.FileManager1", "--object-path", "/org/freedesktop/FileManager1"])
            .args(["--method", "org.freedesktop.FileManager1.ShowItems", &format!("['{}']", uri.replace('\'', "%27")), ""])
            .status()
            .is_ok_and(|status| status.success());
        if shown {
            return;
        }
        std::process::Command::new("xdg-open").arg(path.parent().unwrap_or(path)).spawn()
    } else {
        std::process::Command::new("/usr/bin/open").arg("-R").arg(path).spawn()
    };
    drop(spawned);
}

/// A path with its links followed, as `canonicalize` gives it, but written as people and other programs write paths:
/// on Windows `canonicalize` answers in the `\\?\C:\…` form, which Node cannot start a script from.
pub fn real(path: &std::path::Path) -> std::io::Result<PathBuf> {
    let real = path.canonicalize()?;
    #[cfg(windows)]
    if let Some(plain) = real.to_str().and_then(|text| text.strip_prefix(r"\\?\")) {
        if !plain.starts_with("UNC\\") {
            return Ok(PathBuf::from(plain));
        }
    }
    Ok(real)
}
