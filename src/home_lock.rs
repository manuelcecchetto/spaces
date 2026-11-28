//! One window with its brain per home. Two brains on one home write the same storage, and the second one's writes
//! can leave a document that no longer loads, which ends every conversation (`brain/src/recover.ts`). Evidence:
//! 2026-11-19, `Spaces --version` started a second app and brain on the person's home.
//!
//! The window holds an exclusive lock on `<home>/spaces.lock` for as long as it runs (`flock` on a Mac, `LockFileEx`
//! on Windows, both through `File::try_lock`); the system lets it go when the program ends, however it ends, so no
//! lock outlives its window. The file is not inherited: the brain does not hold it, and its own guard is the socket
//! (`anotherBrain`).

use std::{
    fs::{File, OpenOptions, TryLockError},
    io,
    path::Path,
};

/// Takes the home for this window: `Ok(None)` while another window holds it.
pub fn hold(home: &Path) -> io::Result<Option<File>> {
    std::fs::create_dir_all(home)?;
    let file = OpenOptions::new().create(true).truncate(false).read(true).write(true).open(home.join("spaces.lock"))?;
    match file.try_lock() {
        Ok(()) => Ok(Some(file)),
        Err(TryLockError::WouldBlock) => Ok(None),
        Err(TryLockError::Error(error)) => Err(error),
    }
}

/// Whether a window has this home now. Looking takes the lock for a moment and lets it go at once.
pub fn held(home: &Path) -> bool {
    matches!(hold(home), Ok(None))
}

#[cfg(test)]
mod tests {
    use super::hold;

    #[test]
    fn a_second_holder_is_refused_until_the_first_lets_go() {
        let home = std::env::temp_dir().join(format!("spaces-lock-{}", std::process::id()));
        let first = hold(&home).unwrap();
        assert!(first.is_some(), "the first window takes the home");
        assert!(hold(&home).unwrap().is_none(), "a second window on the same home is refused");
        drop(first);
        assert!(hold(&home).unwrap().is_some(), "the home is free once the first lets go");
        let _ = std::fs::remove_dir_all(&home);
    }
}
