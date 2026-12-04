//! A phone's copy of the Mac's published app and uploads (`remote.files`, `remote.file` in `brain/src/remote.ts`).
//!
//! Each pairing has its own home. Build a complete app beside the one in use, verifying downloaded
//! bytes against the list's content stamps, then atomically choose it. The old in-place `live/`
//! copy can seed the first generation if it matches its manifest. Uploads are independent files.

use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
    sync::{Arc, atomic::Ordering},
};

use anyhow::{Context, anyhow};
use base64::Engine;
use serde_json::{Value, json};

use crate::brain::Brain;

const MANIFEST: &str = ".mirror.json";
/// Requests in flight at once: each is sent as it is made, so a batch costs one round trip.
const BATCH: usize = 32;
/// The same for the uploads, pictures of megabytes each: they share the one connection with every request the views
/// make, which waited behind 32 of them at once, and the app looked frozen for the minute the uploads took.
const PICTURES_BATCH: usize = 2;

/// The upload `path` (under `uploads/`) fetched from the Mac and kept in `into`, for a picture the copy does not
/// have yet: one a conversation made after the uploads were last copied (the agent's screenshots, a picture a tool
/// read), which showed as an empty frame. Blocks: the window's images load off the main thread.
pub fn upload(brain: &Brain, into: &Path, path: &str) -> Option<Vec<u8>> {
    let file = within(into, path).ok()?;
    let content = block_on(brain.call("remote.file", json!({ "root": "uploads", "path": path }))).ok()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(content.as_str()?).ok()?;
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).ok()?;
    }
    // Written beside the others under a name of its own first, so a half-written picture is never read.
    while_paired(brain, || {
        let partial = file.with_extension("partial");
        std::fs::write(&partial, &bytes)?;
        Ok(std::fs::rename(partial, file)?)
    }).ok()?;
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

type Manifest = HashMap<String, (u64, u64)>;

// Orders a final install (or upload write) against forgetting that pairing. Never held across an RPC.
static INSTALL: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn retire(brain: &Brain) {
    let _exclusive = INSTALL.lock().unwrap();
    brain.retire();
}

fn while_paired<T>(brain: &Brain, write: impl FnOnce() -> anyhow::Result<T>) -> anyhow::Result<T> {
    let _exclusive = INSTALL.lock().unwrap();
    anyhow::ensure!(!brain.closed(), "the pairing was forgotten");
    write()
}

fn manifest(at: &Path) -> Option<Manifest> {
    serde_json::from_slice(&std::fs::read(at.join(MANIFEST)).ok()?).ok()
}

/// Called once at startup, before this home's workers exist. A killed process may leave a
/// stage (or the just-replaced generation) behind. Neither is a selected slot.
pub fn discard_stages(home: &Path) {
    if let Ok(entries) = std::fs::read_dir(home.join("mirror")) {
        for entry in entries.flatten() {
            if entry.file_name().to_str().and_then(|n| n.strip_prefix("stage-"))
                .is_some_and(|s| s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit())) {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
}

/// The selected generation, not a half-written staging folder or the old in-place mirror.
pub fn current(home: &Path) -> Option<PathBuf> {
    let root = home.join("mirror");
    #[cfg(not(windows))]
    let app = root.join("app");
    #[cfg(windows)]
    let app = match std::fs::read(root.join("selected")).ok()?.as_slice() {
        b"a" => root.join("a"), b"b" => root.join("b"), _ => return None,
    };
    let live = app.join("live");
    (app.join(MANIFEST).is_file() && live.join("main.js").is_file()).then_some(live)
}

// A script imports relative to its canonical root. Keep that path stable on Apple and Linux,
// including for a quiet publish: rename both directory entries in one filesystem operation.
#[cfg(not(windows))]
fn select(stage: &Path, root: &Path) -> std::io::Result<()> {
    use std::{ffi::CString, os::unix::ffi::OsStrExt};
    let app = root.join("app");
    if !app.exists() { return std::fs::rename(stage, app); }
    let (a,b) = (CString::new(stage.as_os_str().as_bytes())?, CString::new(app.as_os_str().as_bytes())?);
    // SAFETY: two owned NUL-terminated paths in the same directory.
    #[cfg(target_vendor = "apple")]
    let result = unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), libc::RENAME_SWAP) };
    #[cfg(not(target_vendor = "apple"))]
    let result = unsafe { libc::renameat2(libc::AT_FDCWD, a.as_ptr(), libc::AT_FDCWD, b.as_ptr(), libc::RENAME_EXCHANGE) };
    if result == 0 { Ok(()) } else { Err(std::io::Error::last_os_error()) }
}

// Windows cannot exchange directories. Select a completed slot by atomic file replacement;
// the window remounts on a changed copy there, since its old runtime imports from the old slot.
#[cfg(windows)]
fn select(stage: &Path, root: &Path) -> std::io::Result<()> {
    let selector = root.join("selected");
    let slot = if std::fs::read(&selector).ok().as_deref() == Some(b"a") { "b" } else { "a" };
    let app = root.join(slot);
    if app.exists() { std::fs::remove_dir_all(&app)?; }
    std::fs::rename(stage, app)?;
    let next = root.join("selected.next");
    std::fs::write(&next, slot)?;
    std::fs::rename(next, selector)
}

struct Stage(PathBuf);
impl Stage {
    fn new(home: &Path) -> anyhow::Result<Self> {
        let root = home.join("mirror");
        std::fs::create_dir_all(&root)?;
        let mut nonce = [0; 8];
        ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut nonce).map_err(|_| anyhow!("no randomness"))?;
        let path = root.join(format!("stage-{:016x}", u64::from_ne_bytes(nonce)));
        std::fs::create_dir(&path)?;
        Ok(Self(path))
    }

    fn install(self, brain: &Brain, files: &Manifest) -> anyhow::Result<()> {
        anyhow::ensure!(files.contains_key("main.js"), "the list has no main.js");
        std::fs::write(self.0.join(MANIFEST), serde_json::to_vec(files)?)?;
        while_paired(brain, || Ok(select(&self.0, self.0.parent().unwrap())?))
    }
}
impl Drop for Stage {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

/// On the first run after upgrading, admit an old in-place copy only after checking every
/// file against its last manifest. Omit files not in it. A torn legacy copy needs a download.
pub fn migrate(brain: &Brain, home: &Path) -> anyhow::Result<()> {
    if current(home).is_some() { return Ok(()); }
    let old = home.join("live");
    let Some(files) = manifest(&old) else { return Ok(()) };
    let stage = Stage::new(home)?;
    for (name, stamp) in &files {
        let bytes = std::fs::read(within(&old, name)?)?;
        checked(&bytes, *stamp)?;
        write(&within(&stage.0.join("live"), name)?, &bytes)?;
    }
    stage.install(brain, &files)
}

fn checked(bytes: &[u8], expected: (u64, u64)) -> anyhow::Result<()> {
    let digest = ring::digest::digest(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY, bytes);
    let stamp = digest.as_ref()[..6].iter().fold(0u64, |v, b| (v << 8) | u64::from(*b));
    anyhow::ensure!(expected == (bytes.len() as u64, stamp), "file changed since it was listed");
    Ok(())
}

fn write(file: &Path, bytes: &[u8]) -> anyhow::Result<()> {
    std::fs::create_dir_all(file.parent().unwrap())?;
    Ok(std::fs::write(file, bytes)?)
}

type Reply = Result<Value, String>;

fn listing(reply: Reply) -> anyhow::Result<Manifest> {
    let reply = reply.map_err(anyhow::Error::msg)?;
    let rows: Vec<(String,u64,u64)> = serde_json::from_value(reply["files"].clone()).context("the Mac's list of files")?;
    Ok(rows.into_iter().map(|(name,size,stamp)| (name,(size,stamp))).collect())
}

/// Fetch a complete generation off-screen. A dropped connection, a newer publish mid-fetch,
/// or a failed disk write can only discard the stage, never change the selected app.
pub async fn app(brain: Arc<Brain>, home: PathBuf, snapshot: Value) -> anyhow::Result<bool> {
    copy_app(&brain, &home, &snapshot, |method, params| brain.call(method, params)).await
}

async fn copy_app<F: Future<Output = Reply>>(
    brain: &Brain, home: &Path, snapshot: &Value, call: impl Fn(&'static str, Value) -> F,
) -> anyhow::Result<bool> {
    let files = listing(call("remote.files", json!({"root":"live"})).await)?;
    let base = current(home);
    // A publish can overtake our list. Its own revision, not the one we started on, must
    // get the receipt. An interrupted verification is a failed copy, never an acknowledgement.
    let still_current = || async {
        let now = call("watch", json!({"topic":"app", "rev":0})).await.map_err(anyhow::Error::msg)?;
        anyhow::ensure!(now["rev"] == snapshot["rev"] && now["epoch"] == snapshot["epoch"] &&
            now["value"]["commit"] == snapshot["value"]["commit"], "another app revision is ready");
        Ok::<_, anyhow::Error>(())
    };
    let old = base.as_deref().and_then(Path::parent).and_then(manifest);
    if old.as_ref() == Some(&files) {
        still_current().await?;
        return Ok(false);
    }
    let stage = Stage::new(home)?;
    let mut wanted = Vec::new();
    for (name, stamp) in &files {
        let file = within(&stage.0.join("live"), name)?;
        if let Some(base) = &base && old.as_ref().and_then(|m| m.get(name)) == Some(stamp) {
            let source = base.join(name);
            std::fs::create_dir_all(file.parent().unwrap())?;
            if std::fs::hard_link(&source, &file).is_ok() { continue; }
            if std::fs::copy(source, file).is_ok() { continue; }
        }
        wanted.push((name, *stamp));
    }
    brain.fetched.store(0, Ordering::Relaxed);
    brain.wanted.store(wanted.len(), Ordering::Relaxed);
    for batch in wanted.chunks(BATCH) {
        let calls: Vec<_> = batch.iter().map(|(name, _)| call("remote.file", json!({"root":"live","path":name}))).collect();
        for ((name, stamp), call) in batch.iter().zip(calls) {
            let bytes = decode(call.await)?;
            checked(&bytes, *stamp).with_context(|| name.to_string())?;
            write(&within(&stage.0.join("live"), name)?, &bytes)?;
            brain.fetched.fetch_add(1, Ordering::Relaxed);
        }
    }
    still_current().await?;
    stage.install(brain, &files)?;
    Ok(true)
}

fn decode(reply: Reply) -> anyhow::Result<Vec<u8>> {
    let value = reply.map_err(anyhow::Error::msg)?;
    Ok(base64::engine::general_purpose::STANDARD.decode(value.as_str().context("missing file contents")?)?)
}

pub async fn uploads(brain: Arc<Brain>, into: PathBuf) -> anyhow::Result<()> {
    let files = listing(brain.call("remote.files", json!({"root":"uploads"})).await)?;
    let old = manifest(&into).unwrap_or_default();
    let wanted: Vec<_> = files.iter().filter(|(name,(size,_))| old.get(*name).map(|s| s.0) != Some(*size) || !into.join(name).is_file()).collect();
    for batch in wanted.chunks(PICTURES_BATCH) {
        let calls: Vec<_> = batch.iter().map(|(name,_)| brain.call("remote.file", json!({"root":"uploads","path":name}))).collect();
        for ((name,_), call) in batch.iter().zip(calls) {
            let bytes = decode(call.await)?;
            while_paired(&brain, || write(&within(&into, name)?, &bytes))?;
        }
    }
    while_paired(&brain, || {
        for name in old.keys().filter(|n| !files.contains_key(*n)) { let _ = std::fs::remove_file(within(&into,name)?); }
        write(&into.join(MANIFEST), &serde_json::to_vec(&files)?)
    })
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
    use super::*;

    #[test]
    fn interrupted_first_copy_and_update_can_retry_the_same_revision() {
        let home = std::env::temp_dir().join(format!("spaces-mirror-retry-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let brain = Brain::own(&home); // only scripted read replies below; no process or socket
        let sync = |rev: u64, content: &[u8], lose_file: bool, announced: u64| {
            let snap = |r| json!({"rev":r, "epoch":"one", "value":{"commit":format!("r{r}")}});
            let hash = ring::digest::digest(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY, content);
            let stamp = hash.as_ref()[..6].iter().fold(0u64, |v,b| v*256 + u64::from(*b));
            pollster::block_on(copy_app(&brain, &home, &snap(rev), |method, _| std::future::ready(match method {
                "remote.files" => Ok(json!({"files":[["main.js",content.len(),stamp]]})),
                "remote.file" if lose_file => Err("the connection was lost".into()),
                "remote.file" => Ok(json!(base64::engine::general_purpose::STANDARD.encode(content))),
                "watch" => Ok(snap(announced)),
                _ => panic!("unexpected call"),
            })))
        };
        assert!(sync(1,b"old",true,1).is_err());
        assert!(current(&home).is_none());
        assert!(sync(1,b"old",false,1).unwrap());
        assert!(sync(2,b"new",true,2).is_err());
        assert!(sync(2,b"new",false,3).is_err()); // overtaken before the selection, no receipt
        let read = || std::fs::read(current(&home).unwrap().join("main.js")).unwrap();
        assert_eq!(read(), b"old");
        assert!(sync(2,b"new",false,2).unwrap());
        assert_eq!(read(), b"new");
        assert!(!sync(2,b"new",false,2).unwrap());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn only_a_complete_generation_is_selected() {
        let home = std::env::temp_dir().join(format!("spaces-mirror-generations-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let brain = Brain::own(&home); // never woken
        let files = Manifest::from([("main.js".into(), (1,0))]);
        let make = |bytes: &[u8]| {
            let stage = Stage::new(&home).unwrap();
            write(&stage.0.join("live/main.js"),bytes).unwrap();
            stage
        };
        write(&home.join("live/main.js"), b"unverified legacy copy").unwrap();
        assert!(current(&home).is_none());
        make(b"1").install(&brain, &files).unwrap();
        let read = || std::fs::read(current(&home).unwrap().join("main.js")).unwrap();
        let partial = make(b"2");
        assert_eq!(read(), b"1");
        assert!(partial.install(&brain, &Manifest::new()).is_err());
        assert_eq!(read(), b"1");
        make(b"3").install(&brain, &files).unwrap();
        assert_eq!(read(), b"3");
        let late = make(b"4");
        retire(&brain);
        assert!(late.install(&brain, &files).is_err());
        assert_eq!(read(), b"3");
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_torn_legacy_copy_and_a_changed_remote_file_fail_content_verification() {
        let home = std::env::temp_dir().join(format!("spaces-mirror-migrate-{}",std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let old = home.join("live");
        let brain = Brain::own(&home);
        let files = Manifest::from([("main.js".into(), (3,0xa9993e364706))]); // SHA-1 of abc
        write(&old.join(MANIFEST), &serde_json::to_vec(&files).unwrap()).unwrap();
        write(&old.join("main.js"), b"abd").unwrap();
        assert!(migrate(&brain, &home).is_err());
        assert!(current(&home).is_none());
        write(&old.join("main.js"), b"abc").unwrap();
        write(&old.join("unlisted.js"), b"not part of this generation").unwrap();
        migrate(&brain, &home).unwrap();
        let selected = current(&home).unwrap();
        assert_eq!(std::fs::read(selected.join("main.js")).unwrap(), b"abc");
        assert!(!selected.join("unlisted.js").exists());
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_path_that_leaves_the_copy_is_refused() {
        let into = std::path::Path::new("/copy");
        assert!(super::within(into, "spaces/a.js").is_ok());
        for bad in ["../x", "/etc/passwd", "a/../../x", "", "./a"] {
            assert!(super::within(into, bad).is_err(), "{bad}");
        }
    }
}
