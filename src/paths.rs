//! Where the app keeps what it writes, by the conventions of the system it runs on: on a Mac its state in
//! `~/Library/Application Support/<name>` and its logs in `~/Library/Logs/<name>`; on Windows both under
//! `%LOCALAPPDATA%\<name>` (state) and `%LOCALAPPDATA%\<name>\Logs`. The brain follows the same rule (`brain/src/home.ts`).

use std::path::PathBuf;

/// The folder a home named `name` ("Spaces", "Spaces-dev") lives in.
pub fn support(name: &str) -> PathBuf {
    if cfg!(windows) {
        local_app_data().join(name)
    } else {
        user().join("Library").join("Application Support").join(name)
    }
}

/// The installed app's logs: the brain's, the panics', the commands'.
pub fn logs() -> Option<PathBuf> {
    if cfg!(windows) {
        let base = std::env::var_os("LOCALAPPDATA")?;
        return Some(PathBuf::from(base).join("Spaces").join("Logs"));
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
