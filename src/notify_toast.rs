//! Notifications on Windows and Linux (the desktop's notification service over D-Bus): the brain's `host/notify` items (`notify.rs` says what they are) posted as toast
//! notifications through GPUI, under the app's own identity (`set_app_identity`, given once at start in `kernel.rs`),
//! so they carry the name Spaces and a click opens the space or conversation they are about. Windows asks nothing
//! before the first one; the person turns them off in the system's Settings › Notifications, which the app cannot
//! read, so it tells the brain they are allowed.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use gpui_kit::*;
use serde_json::{Value, json};

use crate::brain::Brain;

pub fn follow(side: Arc<crate::sides::Side>, window: &mut Window, cx: &mut App) {
    let brain: Arc<Brain> = side.brain.clone();
    // Each toast's tag, with the space and conversation a click opens.
    let posted: Arc<Mutex<HashMap<String, (String, String)>>> = Arc::default();
    let known = posted.clone();
    cx.on_system_notification_response(move |response, _| {
        let Some((space, chat)) = known.lock().unwrap().get(response.tag.as_ref()).cloned() else { return };
        // In this window alone, not through the brain to every window of it (`notify.rs`).
        match chat.parse::<u64>() {
            Ok(chat) => crate::bus::post("visit".into(), json!({ "chat": chat })),
            Err(_) if space.is_empty() => return,
            Err(_) => crate::bus::post("open".into(), json!({ "space": space })),
        }
    });
    drop(brain.call("host.notifier", json!({ "status": "allowed", "bundle": crate::kernel::IDENTITY })));
    window
        .spawn(cx, async move |cx| {
            // What the topic holds when the window opens was for an earlier window.
            let Some(first) = brain.watch("host/notify", 0).await else { return };
            let mut rev = first.rev;
            let mut seen = newest(&first.value);
            loop {
                let Some(next) = brain.watch("host/notify", rev).await else { return };
                rev = next.rev;
                if next.again {
                    seen = newest(&next.value);
                    continue;
                }
                for item in next.value["items"].as_array().into_iter().flatten() {
                    let n = item["n"].as_u64().unwrap_or(0);
                    if n <= seen {
                        continue;
                    }
                    seen = n;
                    let text = |key: &str| item[key].as_str().unwrap_or_default().to_owned();
                    let (space, title, subtitle, body) = (text("space"), text("title"), text("subtitle"), text("body"));
                    let chat = item["chat"].as_u64().map(|chat| chat.to_string()).unwrap_or_default();
                    let tag = format!("spaces-{n}");
                    posted.lock().unwrap().insert(tag.clone(), (space, chat));
                    // A toast has a title and lines under it: the subtitle (the space's name) goes first.
                    let body = if subtitle.is_empty() { body } else if body.is_empty() { subtitle } else { format!("{subtitle}\n{body}") };
                    let _ = cx.update(|_, cx| {
                        cx.show_system_notification(SystemNotification { tag: tag.into(), title: title.into(), body: body.into(), actions: Vec::new() })
                    });
                }
            }
        })
        .detach();
}

/// The highest number among the notifications a value of the topic holds.
fn newest(value: &Value) -> u64 {
    value["items"].as_array().into_iter().flatten().filter_map(|item| item["n"].as_u64()).max().unwrap_or(0)
}

/// Nothing to look at again: Windows does not tell an app whether its notifications are on.
pub fn check() {}
