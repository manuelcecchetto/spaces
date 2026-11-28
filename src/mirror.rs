//! A phone's copy of the Mac's published app and uploads (`remote.files`, `remote.file` in `brain/src/remote.ts`).
//!
//! The phone runs the app's scripts itself, so it keeps the files of `live/` and `uploads/` in its own home. A file
//! is fetched when its size or time of change differ from the copy's, and a file the Mac no longer has is removed.
//! What the copy holds is kept in `.mirror.json` beside it. The Mac stamps each file by what it holds
//! (`listFiles` in `remote.ts`), so a publish fetches only what changed, and lists only what a phone runs.
//!
//! The app's files are fetched first and written together at the end: a phone opens with the copy it has while
//! this brings it up to date, and a copy half old and half new could load a module that asks another for what it
//! does not have yet. `FETCHED` and `WANTED` say how far it has come, for the waiting screen of a first copy.

use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

use anyhow::{Context, anyhow};
use base64::Engine;
use serde_json::json;

use crate::brain::Brain;

const MANIFEST: &str = ".mirror.json";
/// Requests in flight at once: each is sent as it is made, so a batch costs one round trip.
const BATCH: usize = 32;
/// The same for the uploads, pictures of megabytes each: they share the one connection with every request the views
/// make, which waited behind 32 of them at once, and the app looked frozen for the minute the uploads took.
const PICTURES_BATCH: usize = 2;

/// The phone's link to the Mac, for an upload fetched when it is first shown (`upload`).
static LINK: std::sync::OnceLock<Arc<Brain>> = std::sync::OnceLock::new();

/// Remembers the link to the Mac, on a phone, so a picture the copy does not have yet can be fetched when it is shown.
pub fn link(brain: Arc<Brain>) {
    let _ = LINK.set(brain);
}

/// The upload `path` (under `uploads/`) fetched from the Mac and kept in `into`, for a picture the copy does not
/// have yet: one a conversation made after the uploads were last copied (the agent's screenshots, a picture a tool
/// read), which showed as an empty frame. Blocks: the window's images load off the main thread.
pub fn upload(into: &Path, path: &str) -> Option<Vec<u8>> {
    let brain = LINK.get()?;
    let file = within(into, path).ok()?;
    let content = block_on(brain.call("remote.file", json!({ "root": "uploads", "path": path }))).ok()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(content.as_str()?).ok()?;
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).ok()?;
    }
    // Written beside the others under a name of its own first, so a half-written picture is never read.
    let partial = file.with_extension("partial");
    std::fs::write(&partial, &bytes).ok()?;
    std::fs::rename(&partial, &file).ok()?;
    Some(bytes)
}

/// Runs a future on this thread, parking it until the future is woken.
fn block_on<F: std::future::Future>(future: F) -> F::Output {
    struct Unpark(std::thread::Thread);
    impl std::task::Wake for Unpark {
        fn wake(self: Arc<Self>) {
            self.0.unpark();
        }
    }
    let waker = Arc::new(Unpark(std::thread::current())).into();
    let mut context = std::task::Context::from_waker(&waker);
    let mut future = std::pin::pin!(future);
    loop {
        if let std::task::Poll::Ready(value) = future.as_mut().poll(&mut context) {
            return value;
        }
        std::thread::park();
    }
}

/// How many of the app's files the copy being brought up to date has fetched, and of how many.
pub static FETCHED: AtomicUsize = AtomicUsize::new(0);
pub static WANTED: AtomicUsize = AtomicUsize::new(0);

/// Brings `into` up to date with the Mac's `root` ("live" or "uploads"). Returns how many files were fetched.
pub async fn mirror(brain: Arc<Brain>, root: &'static str, into: PathBuf) -> anyhow::Result<usize> {
    let app = root == "live";
    let listed = brain.call("remote.files", json!({ "root": root })).await.map_err(|error| anyhow!("{error}"))?;
    let remote: Vec<(String, u64, u64)> = serde_json::from_value(listed["files"].clone()).context("the Mac's list of files")?;
    std::fs::create_dir_all(&into)?;
    let manifest_path = into.join(MANIFEST);
    let mut manifest: HashMap<String, (u64, u64)> =
        std::fs::read(&manifest_path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();

    // A stamp of 0 is a file never written again under its name (an upload): the same size is the same file, whatever
    // the copy noted for it before.
    let same = |held: Option<&(u64, u64)>, size: u64, stamp: u64| held.is_some_and(|held| held.0 == size && (stamp == 0 || held.1 == stamp));
    let wanted: Vec<&(String, u64, u64)> =
        remote.iter().filter(|(path, size, stamp)| !same(manifest.get(path), *size, *stamp) || !into.join(path).is_file()).collect();
    if app {
        FETCHED.store(0, Ordering::Relaxed);
        WANTED.store(wanted.len(), Ordering::Relaxed);
    }
    let write = |file: &Path, bytes: &[u8]| -> anyhow::Result<()> {
        if let Some(parent) = file.parent() {
            std::fs::create_dir_all(parent)?;
        }
        Ok(std::fs::write(file, bytes)?)
    };
    let mut fetched = Vec::new();
    for batch in wanted.chunks(if app { BATCH } else { PICTURES_BATCH }) {
        let calls: Vec<_> = batch.iter().map(|(path, _, _)| brain.call("remote.file", json!({ "root": root, "path": path }))).collect();
        for ((path, size, time), call) in batch.iter().zip(calls) {
            let file = within(&into, path)?;
            let content = call.await.map_err(|error| anyhow!("{path}: {error}"))?;
            let bytes = base64::engine::general_purpose::STANDARD.decode(content.as_str().unwrap_or_default())?;
            if app {
                FETCHED.fetch_add(1, Ordering::Relaxed);
                fetched.push((file, bytes, path.clone(), (*size, *time)));
            } else {
                write(&file, &bytes)?;
                manifest.insert(path.clone(), (*size, *time));
            }
        }
    }
    for (file, bytes, path, stamp) in fetched {
        write(&file, &bytes)?;
        manifest.insert(path, stamp);
    }

    let kept: std::collections::HashSet<&str> = remote.iter().map(|(path, _, _)| path.as_str()).collect();
    for path in manifest.keys().filter(|path| !kept.contains(path.as_str())).cloned().collect::<Vec<_>>() {
        if let Ok(file) = within(&into, &path) {
            drop(std::fs::remove_file(file));
        }
        manifest.remove(&path);
    }
    std::fs::write(&manifest_path, serde_json::to_vec(&manifest)?)?;
    Ok(wanted.len())
}

/// `path` under `into`, refusing one that would leave it.
fn within(into: &Path, path: &str) -> anyhow::Result<PathBuf> {
    let relative = Path::new(path);
    if path.is_empty() || relative.components().any(|part| !matches!(part, Component::Normal(_))) {
        return Err(anyhow!("{path} is not a file of the app"));
    }
    Ok(into.join(relative))
}

/// For the window's problem line.
pub fn describe(error: &anyhow::Error) -> String {
    format!("Could not copy the app from your Mac: {error:#}")
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_path_that_leaves_the_copy_is_refused() {
        let into = std::path::Path::new("/copy");
        assert!(super::within(into, "spaces/a.js").is_ok());
        for bad in ["../x", "/etc/passwd", "a/../../x", "", "./a"] {
            assert!(super::within(into, bad).is_err(), "{bad}");
        }
    }
}
