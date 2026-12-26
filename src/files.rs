//! The system's dialog for choosing files, opened for the app.
//!
//! A script cannot open it, and should never have to ask the person to type a path. The brain asks through the
//! `host/pick` topic and is answered with `host.picked` and the paths chosen, none when the dialog was closed. What
//! is dropped on the window goes the same way, from the kernel's own element (`kernel.rs`).

use std::{path::PathBuf, sync::Arc};

use gpui_kit::*;
use serde_json::{Value, json};

use crate::brain::Brain;

/// What a paste hands the app instead of text: files copied in the Finder, or a picture (a screenshot), which is
/// written to a folder of its own first. Text, and a picture copied with its text, stay the field's to insert.
/// Returns the paths and the folder to remove once the brain has kept its copy.
pub fn pasted(item: &ClipboardItem) -> Option<(Vec<PathBuf>, Option<PathBuf>)> {
    match item.entries().first()? {
        ClipboardEntry::ExternalPaths(paths) => Some((paths.paths().to_vec(), None)),
        ClipboardEntry::Image(image) => {
            let folder = std::env::temp_dir().join(format!("spaces-paste-{}-{}", std::process::id(), image.id));
            let path = folder.join(format!("Pasted image.{}", image.format.extension()));
            let written = std::fs::create_dir_all(&folder).and_then(|()| std::fs::write(&path, &image.bytes));
            match written {
                Ok(()) => Some((vec![path], Some(folder))),
                Err(error) => {
                    tracing::warn!("the pasted picture could not be written: {error}");
                    None
                }
            }
        }
        ClipboardEntry::String(_) => None,
    }
}

/// Hands files dropped or pasted on this window to the brain to keep, then to this window's own views (`drop` on the
/// bus), never through the brain's `ui` topic: every window following the brain reads that, so a paste in one client
/// window attached the picture in the Mac's window and every other client's too. Its own brain reads the files where
/// they are; the brain of another computer (this desktop is its window) cannot, since the paths are this computer's,
/// so they are sent with their bytes and kept there as a phone's photos are (`files.receive`).
pub async fn hand_over(side: &crate::sides::Side, paths: &[PathBuf]) -> bool {
    // Keeping takes a moment (a copy, a tile, and for another computer the bytes over the connection): the window
    // is told at once how many files are coming, so the field shows a tile for each while it waits, and when it ends.
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    side.bus.post("drop-started".into(), json!({ "id": id, "count": paths.len() }));
    let kept = hand(&side.brain, paths, &side.bus).await;
    let taken = kept.is_some() && side.shown();
    if let Some(kept) = kept {
        if taken { side.bus.post("drop".into(), kept); }
        else { crate::bus::post("action-error".into(), json!({"text":"Attachment cancelled because you switched computers."})); }
    }
    side.bus.post("drop-ended".into(), json!({ "id": id }));
    taken
}

/// Hands files pasted or dropped on the menu bar's panel (`tray.rs`) to its notch, which is `place` "tray" on the bus of
/// this computer's own Spaces: not as `drop`, which the main window's `main.js` routes to the field in sight there.
pub async fn hand_to(brain: &Brain, bus: &crate::bus::Bus, place: &str, paths: &[PathBuf]) {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let id = format!("{place}-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    bus.post("attaching".into(), json!({ "to": place, "id": id, "count": paths.len() }));
    if let Some(kept) = hand(brain, paths, bus).await {
        bus.post("attach".into(), json!({ "to": place, "files": kept }));
    }
    bus.post("attaching".into(), json!({ "id": id, "count": 0 }));
}

/// Has the brain keep the files, and says on `bus` what could not be kept. The files kept, unless none were.
async fn hand(brain: &Brain, paths: &[PathBuf], bus: &crate::bus::Bus) -> Option<Value> {
    // How many were asked to be kept: `local::read` already said why it left some out.
    let (kept, asked) = if brain.away() {
        let sent: Vec<Value> = crate::local::read(paths).into_iter().map(|(name, data)| json!({ "name": name, "data": data })).collect();
        if sent.is_empty() {
            return None;
        }
        let asked = sent.len();
        (brain.call("files.receive", json!({ "files": sent })).await, asked)
    } else {
        (brain.call("files.keep", json!({ "paths": self::paths(paths) })).await, paths.len())
    };
    match kept {
        Ok(kept) => {
            let count = kept.as_array().map_or(0, Vec::len);
            // Said, not only logged: to the person a file that did not attach is a drop that did nothing.
            if let Some(text) = left_out(asked, count) {
                tracing::warn!("{text}");
                bus.post("action-error".into(), json!({ "text": text }));
            }
            (count > 0).then_some(kept)
        }
        Err(error) => {
            tracing::warn!("the files could not be handed over: {error}");
            bus.post("action-error".into(), json!({ "text": "That could not be attached. Try again." }));
            None
        }
    }
}

/// What to tell the person when fewer files were kept than handed over: they may have been moved, deleted or unreadable.
fn left_out(asked: usize, kept: usize) -> Option<String> {
    let left = asked.saturating_sub(kept);
    match left {
        0 => None,
        _ if kept == 0 && asked == 1 => Some("That file could not be attached: it may have been moved or cannot be read. Try it again from the Finder.".into()),
        _ if kept == 0 => Some("Those files could not be attached: they may have been moved or cannot be read. Try them again from the Finder.".into()),
        1 => Some(format!("1 of {asked} files could not be attached: it may have been moved or cannot be read.")),
        _ => Some(format!("{left} of {asked} files could not be attached: they may have been moved or cannot be read.")),
    }
}

#[cfg(test)]
mod tests {
    use super::left_out;

    #[test]
    fn a_file_left_out_is_said() {
        assert_eq!(left_out(2, 2), None);
        assert!(left_out(1, 0).unwrap().starts_with("That file"));
        assert!(left_out(3, 0).unwrap().starts_with("Those files"));
        assert!(left_out(3, 2).unwrap().starts_with("1 of 3"));
        assert!(left_out(4, 1).unwrap().starts_with("3 of 4"));
    }
}

pub fn paths(paths: &[PathBuf]) -> Value {
    json!(paths.iter().map(|path| path.to_string_lossy().into_owned()).collect::<Vec<_>>())
}

pub fn follow(brain: Arc<Brain>, window: &mut Window, cx: &mut App) {
    window
        .spawn(cx, async move |cx| {
            // What the topic holds now was asked of an earlier window.
            let Some(first) = brain.watch("host/pick", 0).await else { return };
            let mut rev = first.rev;
            loop {
                let Some(next) = brain.watch("host/pick", rev).await else { return };
                rev = next.rev;
                // A new brain's topic holds what was asked of the one before it, if anything.
                if next.again {
                    continue;
                }
                let request = next.value.clone();
                if request["n"].is_null() {
                    continue;
                }
                // Folders instead of files when asked: Settings chooses where the person's skills are.
                let directories = request["directories"].as_bool().unwrap_or(false);
                let options = PathPromptOptions {
                    files: !directories,
                    directories,
                    multiple: request["multiple"].as_bool().unwrap_or(true),
                    prompt: request["prompt"].as_str().map(|prompt| SharedString::from(prompt.to_owned())),
                };
                let Ok(chosen) = cx.update(|_, cx| crate::local::prompt_for_paths(options, cx)) else { return };
                let reply = match chosen.await {
                    Ok(Ok(chosen)) => json!({ "n": request["n"], "paths": paths(&chosen.unwrap_or_default()) }),
                    Ok(Err(error)) => json!({ "n": request["n"], "error": error.to_string() }),
                    Err(_) => json!({ "n": request["n"], "error": "the dialog was closed before it answered" }),
                };
                drop(brain.call("host.picked", reply));
            }
        })
        .detach();
}
