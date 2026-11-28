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
pub async fn hand_over(brain: &Brain, paths: &[PathBuf]) {
    let kept = if crate::remote() {
        let sent: Vec<Value> = crate::local::read(paths).into_iter().map(|(name, data)| json!({ "name": name, "data": data })).collect();
        if sent.is_empty() {
            return;
        }
        brain.call("files.receive", json!({ "files": sent })).await
    } else {
        brain.call("files.keep", json!({ "paths": self::paths(paths) })).await
    };
    match kept {
        Ok(kept) if kept.as_array().is_some_and(|kept| !kept.is_empty()) => crate::bus::post("drop".into(), kept),
        Ok(_) => tracing::warn!("none of the files handed over were kept"),
        Err(error) => tracing::warn!("the files could not be handed over: {error}"),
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
                let Ok(chosen) = cx.update(|_, cx| cx.prompt_for_paths(options)) else { return };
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
