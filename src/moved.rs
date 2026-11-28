//! The app was called pigna-spaces until 2026-11-16 and kept its state in `~/Library/Application Support/pigna-spaces`.
//! The first start under the new name copies that folder to `…/Spaces` and leaves the old one as it is, a backup
//! nothing reads again. The copy is made beside its place and renamed in one step, so a copy that stops halfway
//! is never taken for a home; on APFS the files are clones and take no room until one side changes. A note in the
//! new home, `moved-from.json`, tells the brain to bring the paths written in the person's spaces along
//! (`brain/src/moved.ts`). The logs in `~/Library/Logs` come over the same way.
//!
//! Nothing is copied while the old app is open: its brain could be writing the database being copied.

use std::os::unix::fs::FileTypeExt;
use std::path::{Path, PathBuf};

const OLD: &str = "pigna-spaces";
const NEW: &str = "Spaces";

/// Brings the old home over, once. Only the installed app on its own home does it: a run from the repository and a
/// home named by `SPACES_HOME` never had the old name.
pub fn bring_over() {
    if std::env::var_os("SPACES_HOME").is_some() || crate::brain::resources().is_none() {
        return;
    }
    let Some(user) = std::env::var_os("HOME").map(PathBuf::from) else { return };
    let support = user.join("Library/Application Support");
    let (old, new) = (support.join(OLD), support.join(NEW));
    if new.exists() || !old.is_dir() {
        return;
    }
    if std::os::unix::net::UnixStream::connect(old.join("brain.sock")).is_ok() {
        stop("pigna-spaces is still open", "Quit it, then open Spaces again: it copies your spaces over at its first start.");
    }
    let note = format!("{}\n", serde_json::json!({ "from": old, "logs": user.join("Library/Logs").join(OLD) }));
    if let Err(error) = copy_home(&old, &new, &note) {
        stop("Spaces could not copy your spaces over", &format!("{error:#}. Nothing was changed in {}.", old.display()));
    }
    let logs = user.join("Library/Logs");
    if logs.join(OLD).is_dir() && !logs.join(NEW).exists() {
        if let Err(error) = copy_tree(&logs.join(OLD), &logs.join(NEW)) {
            eprintln!("spaces: the old logs were not copied: {error:#}");
        }
    }
}

/// Says why the app cannot start, and ends it: starting on an empty home would hide the person's spaces from them.
fn stop(title: &str, text: &str) -> ! {
    eprintln!("spaces: {title}. {text}");
    let script = "on run argv\ndisplay alert (item 1 of argv) message (item 2 of argv) as critical\nend run";
    let _ = std::process::Command::new("/usr/bin/osascript").args(["-e", script, title, text]).status();
    std::process::exit(1);
}

/// Copies `old` to `new` through a folder beside it, with the note for the brain in it.
fn copy_home(old: &Path, new: &Path, note: &str) -> anyhow::Result<()> {
    let moving = new.with_extension("moving");
    if moving.exists() {
        std::fs::remove_dir_all(&moving)?;
    }
    let done = copy_tree(old, &moving)
        .and_then(|()| Ok(std::fs::write(moving.join("moved-from.json"), note)?))
        .and_then(|()| Ok(std::fs::rename(&moving, new)?));
    if done.is_err() {
        let _ = std::fs::remove_dir_all(&moving);
    }
    done
}

/// Copies a folder with all in it: files with their permissions, links as links. Sockets are left behind: a
/// brain's `brain.sock` belongs to the process that made it.
fn copy_tree(from: &Path, to: &Path) -> anyhow::Result<()> {
    std::fs::create_dir_all(to)?;
    std::fs::set_permissions(to, std::fs::metadata(from)?.permissions())?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let (source, target) = (entry.path(), to.join(entry.file_name()));
        let kind = entry.file_type()?;
        if kind.is_symlink() {
            std::os::unix::fs::symlink(std::fs::read_link(&source)?, &target)?;
        } else if kind.is_dir() {
            copy_tree(&source, &target)?;
        } else if kind.is_file() {
            std::fs::copy(&source, &target).map_err(|error| anyhow::anyhow!("{}: {error}", source.display()))?;
        } else if !kind.is_socket() {
            anyhow::bail!("{} is neither a file, a folder nor a link", source.display());
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("spaces-moved-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn copies_a_home_and_leaves_the_old_one() {
        let dir = scratch("copy");
        let (old, new) = (dir.join("pigna-spaces"), dir.join("Spaces"));
        std::fs::create_dir_all(old.join("app/spaces/mail")).unwrap();
        std::fs::write(old.join("app/spaces/mail/commands.json"), "{}").unwrap();
        std::fs::write(old.join("secrets.json"), "{\"a\":1}").unwrap();
        std::fs::set_permissions(old.join("secrets.json"), std::fs::Permissions::from_mode(0o600)).unwrap();
        std::os::unix::fs::symlink("app", old.join("link")).unwrap();
        let _socket = std::os::unix::net::UnixListener::bind(old.join("brain.sock")).unwrap();

        copy_home(&old, &new, "{\"from\":\"x\"}\n").unwrap();

        assert_eq!(std::fs::read_to_string(new.join("app/spaces/mail/commands.json")).unwrap(), "{}");
        assert_eq!(std::fs::metadata(new.join("secrets.json")).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(std::fs::read_link(new.join("link")).unwrap(), PathBuf::from("app"));
        assert!(!new.join("brain.sock").exists(), "a socket is not copied");
        assert_eq!(std::fs::read_to_string(new.join("moved-from.json")).unwrap(), "{\"from\":\"x\"}\n");
        assert!(old.join("secrets.json").exists() && old.join("brain.sock").exists(), "the old home is untouched");
        assert!(!dir.join("Spaces.moving").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_copy_that_fails_leaves_no_home() {
        let dir = scratch("fail");
        let (old, new) = (dir.join("pigna-spaces"), dir.join("Spaces"));
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("locked"), "x").unwrap();
        std::fs::set_permissions(old.join("locked"), std::fs::Permissions::from_mode(0o000)).unwrap();

        assert!(copy_home(&old, &new, "{}").is_err());

        assert!(!new.exists() && !dir.join("Spaces.moving").exists());
        std::fs::set_permissions(old.join("locked"), std::fs::Permissions::from_mode(0o600)).unwrap();
        std::fs::remove_dir_all(dir).unwrap();
    }
}
