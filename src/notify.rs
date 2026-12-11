//! Notifications of the system, posted by the app, so they carry its icon and name and a click opens the space they
//! are about. The brain publishes them on the `host/notify` topic (`notify` in `brain/src/updates.ts`): the newest
//! few, each with a number, `{ items: [{ n, space, chat?, title, subtitle, body }] }`; the window posts those it has
//! not. One with `chat` is the agent's (`brain/src/alerts.ts`): a click opens that conversation (`visit`).
//!
//! The system lets only an app bundle post them (`UNUserNotificationCenter`). A run that is not one, a debug build
//! from the repository, posts them with `osascript`, as Script Editor. The first one asks the person whether Spaces
//! may notify them, not the app's start: asked out of nowhere, people say no. If they said no, nothing shows, as for
//! any app, and Settings › Notifications says so and opens the system's settings (`host.notifier`, which the app
//! tells after each notification and whenever the window comes to the front).

// `msg_send!` of objc 0.2 names a cfg this crate does not have.
#![allow(unexpected_cfgs)]

use std::{
    ffi::{CStr, CString},
    sync::{Arc, OnceLock},
};

use block::{Block, ConcreteBlock};
use gpui_kit::*;
use objc::{
    class,
    declare::ClassDecl,
    msg_send,
    runtime::{Class, Object, Sel},
    sel, sel_impl,
};
use serde_json::{Value, json};

use crate::brain::Brain;

#[link(name = "UserNotifications", kind = "framework")]
unsafe extern "C" {}

/// `UNNotificationPresentationOptionList | UNNotificationPresentationOptionBanner`: shown while the app is in front too.
const PRESENT: usize = (1 << 3) | (1 << 4);
/// `UNAuthorizationOptionAlert | UNAuthorizationOptionSound`.
const ASK: usize = (1 << 2) | (1 << 1);

/// What the person did with a notification: its space and conversation (empty for none), the action chosen (empty for
/// a plain click), what they typed for a reply, and the notification's `tag`.
/// Last, the side whose brain sent it (`sides.rs`): the window shows that Spaces before it opens anything in it.
type Answer = (String, String, String, String, String, String);
/// Each notification answered, for the window to open or pass on.
static CLICKED: std::sync::LazyLock<(async_channel::Sender<Answer>, async_channel::Receiver<Answer>)> = std::sync::LazyLock::new(async_channel::unbounded);
/// The notification center is set up, and its answers followed, once, whichever side asks first.
static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// `UNNotificationDefaultActionIdentifier`: a click on the notification itself.
const DEFAULT_ACTION: &str = "com.apple.UNNotificationDefaultActionIdentifier";
/// `UNNotificationDismissActionIdentifier`.
const DISMISS_ACTION: &str = "com.apple.UNNotificationDismissActionIdentifier";
/// What macOS allows the app, each time it is looked at, for the brain.
static STATUS: OnceLock<async_channel::Sender<&'static str>> = OnceLock::new();

pub fn follow(side: Arc<crate::sides::Side>, window: &mut Window, cx: &mut App) {
    run(side, false, window, cx);
}

/// A window of another computer's brain (a phone, a desktop client) posts the notifications aimed at it: those of
/// `notifications/all` whose `device` is its own id (`me`, its pairing's) or `"all"`. A plain notification, with no
/// aim, stays the brain's computer's, as it always was: an app file (`seed/brain/alerts.mjs`, an updater) aims one at
/// a device by asking. Only while the app runs: a phone's closed app gets nothing (that would need a push relay).
/// A replacement pairing starts a fresh side, device id, and cursor. A device follows each paired computer.
pub fn follow_device(side: Arc<crate::sides::Side>, window: &mut Window, cx: &mut App) {
    run(side, true, window, cx);
}

/// Whether a notification of `notifications/all` is for the device `me`.
pub fn aimed_at(item: &Value, me: &str) -> bool {
    match item["device"].as_str() {
        Some("all") => !item["except"].as_array().into_iter().flatten().any(|one| one.as_str() == Some(me)),
        Some(device) => device == me,
        None => false,
    }
}

fn run(side: Arc<crate::sides::Side>, device: bool, window: &mut Window, cx: &mut App) {
    let brain: Arc<Brain> = side.brain.clone();
    let me = side.device.clone();
    if device && me.is_none() { return; }
    let whose = match &me { Some(id) => format!("{}/{id}", side.id), None => side.id.clone() };
    let (status, statuses) = async_channel::unbounded::<&'static str>();
    // What the system allows is told to the brain by its own computer's window only: it is that computer's setting.
    let here = !device;
    let first = !STARTED.swap(true, std::sync::atomic::Ordering::Relaxed);
    let posting = bundled() && (!here || STATUS.set(status.clone()).is_ok() || STATUS.get().is_some());
    if posting {
        // SAFETY: the main thread; once, here or earlier from `early`.
        unsafe { set_up() };
        if here {
            check();
        }
    } else if here {
        let _ = status.try_send("script");
    }
    let teller = brain.clone();
    window
        .spawn(cx, async move |_| {
            // SAFETY: plain reads of the main bundle.
            let bundle = unsafe {
                let bundle: *mut Object = msg_send![class!(NSBundle), mainBundle];
                string(msg_send![bundle, bundleIdentifier])
            };
            while let Ok(status) = statuses.recv().await {
                drop(teller.call("host.notifier", json!({ "status": status, "bundle": bundle })).await);
            }
        })
        .detach();
    if first {
    window
        .spawn(cx, async move |cx| {
            while let Ok((space, chat, action, reply, tag, from)) = CLICKED.1.recv().await {
                // The Spaces that sent it; one forgotten since is nobody's.
                // A push opened by the phone's extension names no side: it is of the paired Mac (one is all a phone has).
                // It may have started the app, before the window's scripts listen: its space goes as a link, which
                // waits for the window to be ready (`links.rs`).
                let side = if from.is_empty() {
                    let Some(side) = crate::sides::all().into_iter().find(|side| !side.here) else { continue };
                    if action.is_empty() || action == DEFAULT_ACTION {
                        let valid = !space.is_empty() && space.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '/');
                        if valid {
                            crate::links::receive(format!("spaces://space/{space}"), "system");
                        }
                        continue;
                    }
                    side
                } else {
                    let (from, device) = from.split_once('/').map_or((from.as_str(), None), |(s,d)| (s, Some(d)));
                    let Some(side) = crate::sides::get(from) else { continue };
                    if !side.here && (device.is_none() || device != side.device.as_deref()) { continue; }
                    side
                };
                // A button or a reply of the notification: told to this window's views (`notification` on the bus)
                // and to the brain (`notifications/answered`), for an addition to act on. Nothing opens by itself.
                if !action.is_empty() && action != DEFAULT_ACTION {
                    let answer = json!({ "space": space, "chat": chat.parse::<u64>().ok(), "action": action, "reply": (!reply.is_empty()).then_some(reply), "tag": (!tag.is_empty()).then_some(tag) });
                    side.bus.post("notification".into(), answer.clone());
                    if side.brain.call("host.notificationAnswered", answer).await.is_err() {
                        side.bus.post("action-error".into(), json!({"text":"The computer did not confirm your notification response. Check it before trying again."}));
                    }
                    continue;
                }
                // It opens in the Spaces it is of: the window shows that one first (`Kernel::show_side`), and its
                // views hear the message once they are there.
                if !side.shown() {
                    crate::sides::ask(crate::sides::Ask::Show(side.id.clone()));
                    for _ in 0..150 {
                        if side.shown() {
                            break;
                        }
                        cx.background_executor().timer(std::time::Duration::from_millis(100)).await;
                    }
                    cx.background_executor().timer(std::time::Duration::from_millis(400)).await;
                }
                // A click on this computer's notification opens it in this window alone: sent through the brain
                // (`ui.emit`) it opened in every window of the brain, a phone's and another computer's too.
                match chat.parse::<u64>() {
                    Ok(chat) => side.bus.post("visit".into(), json!({ "chat": chat })),
                    Err(_) if space.is_empty() => continue,
                    Err(_) => side.bus.post("open".into(), json!({ "space": space })),
                }
            }
        })
        .detach();
    }
    let executor = cx.background_executor().clone();
    window
        .spawn(cx, async move |_| {
            let topic = if device { "notifications/all" } else { "host/notify" };
            let mut cursor = crate::bus::Cursor::default();
            while let Some(items) = cursor.next(&brain, topic, "items", &executor).await {
                if brain.closed() { return; }
                for item in &items {
                    if let Some(me) = &me
                        && !aimed_at(item, me)
                    {
                        continue;
                    }
                    let text = |key: &str| item[key].as_str().unwrap_or_default().to_owned();
                    let (space, title, subtitle, body) = (text("space"), text("title"), text("subtitle"), text("body"));
                    let chat = item["chat"].as_u64().map(|chat| chat.to_string()).unwrap_or_default();
                    if posting {
                        let mut extra = Extra::of(item);
                        extra.side = whose.clone();
                        // SAFETY: the main thread; the notification center was set up above.
                        unsafe { post(&space, &chat, &title, &subtitle, &body, extra) };
                    } else {
                        script(&title, &subtitle, &body);
                    }
                }
            }
        })
        .detach();
}

/// Whether this run is an app bundle the system knows: only one can use `UNUserNotificationCenter`, which throws
/// otherwise.
fn bundled() -> bool {
    // SAFETY: plain reads of the main bundle.
    unsafe {
        let bundle: *mut Object = msg_send![class!(NSBundle), mainBundle];
        let identifier: *mut Object = msg_send![bundle, bundleIdentifier];
        let path: *mut Object = msg_send![bundle, bundlePath];
        !identifier.is_null() && !path.is_null() && string(path).ends_with(".app")
    }
}

/// The notification as Script Editor's, for a run that is not an app bundle.
fn script(title: &str, subtitle: &str, body: &str) {
    let lines = ["on run argv", "display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv)", "end run"];
    let mut command = std::process::Command::new("/usr/bin/osascript");
    for line in lines {
        command.args(["-e", line]);
    }
    if let Err(error) = command.args([title, body, subtitle]).spawn() {
        tracing::warn!("could not notify: {error}");
    }
}

unsafe fn nsstring(text: &str) -> *mut Object {
    let text = CString::new(text.replace('\0', "")).unwrap_or_default();
    unsafe { msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()] }
}

unsafe fn string(object: *mut Object) -> String {
    if object.is_null() {
        return String::new();
    }
    let utf8: *const std::os::raw::c_char = unsafe { msg_send![object, UTF8String] };
    if utf8.is_null() { String::new() } else { unsafe { CStr::from_ptr(utf8) }.to_string_lossy().into_owned() }
}

/// The notification center's delegate, which shows notifications while the app is in front and hears their clicks.
unsafe fn set_up() {
    static DONE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if DONE.swap(true, std::sync::atomic::Ordering::Relaxed) {
        return;
    }
    let class = delegate_class();
    unsafe {
        let center: *mut Object = msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
        let delegate: *mut Object = msg_send![class, new];
        // The center does not retain its delegate; this one lives as long as the app.
        let _: () = msg_send![center, setDelegate: delegate];
    }
}

/// The center's delegate set at start, before any window: a press on a push that launched the app is handed to it
/// then, so it must be there early (`push.rs`).
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn early() {
    if bundled() {
        // SAFETY: the main thread, at start.
        unsafe { set_up() };
    }
}

/// Looks at what macOS allows the app now and tells the brain. Nothing in a run that cannot post.
pub fn check() {
    let Some(status) = STATUS.get() else { return };
    let status = status.clone();
    let answer = ConcreteBlock::new(move |settings: *mut Object| {
        // `UNAuthorizationStatus`: not determined, denied, authorized, provisional, ephemeral.
        // SAFETY: the system's settings object, valid for this call.
        let code: isize = unsafe { msg_send![settings, authorizationStatus] };
        let _ = status.try_send(match code {
            0 => "unasked",
            1 => "denied",
            _ => "allowed",
        });
    })
    .copy();
    // SAFETY: the notification center of an app bundle (`STATUS` is set only for one); the answer may come on any thread.
    unsafe {
        let center: *mut Object = msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
        let _: () = msg_send![center, getNotificationSettingsWithCompletionHandler: &*answer];
    }
}

fn delegate_class() -> &'static Class {
    static CLASS: OnceLock<usize> = OnceLock::new();
    let class = *CLASS.get_or_init(|| {
        let mut declared = ClassDecl::new("SpacesNotificationDelegate", class!(NSObject)).expect("the delegate class is declared once");
        // SAFETY: the methods' signatures are those of UNUserNotificationCenterDelegate.
        unsafe {
            declared.add_method(
                sel!(userNotificationCenter:willPresentNotification:withCompletionHandler:),
                will_present as extern "C" fn(&Object, Sel, *mut Object, *mut Object, *mut Object),
            );
            declared.add_method(
                sel!(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:),
                did_receive as extern "C" fn(&Object, Sel, *mut Object, *mut Object, *mut Object),
            );
        }
        declared.register() as *const Class as usize
    });
    // SAFETY: registered above and never disposed.
    unsafe { &*(class as *const Class) }
}

// The completion handlers are blocks, declared as objects: `Block` has no Objective-C type encoding.
extern "C" fn will_present(_: &Object, _: Sel, _center: *mut Object, _notification: *mut Object, handler: *mut Object) {
    // SAFETY: the system hands a valid completion handler taking the presentation options, to be called once.
    unsafe { (*(handler as *mut Block<(usize,), ()>)).call((PRESENT,)) };
}

extern "C" fn did_receive(_: &Object, _: Sel, _center: *mut Object, response: *mut Object, handler: *mut Object) {
    // SAFETY: the response's notification, request and content are the system's objects, valid for this call.
    unsafe {
        let notification: *mut Object = msg_send![response, notification];
        let request: *mut Object = msg_send![notification, request];
        let content: *mut Object = msg_send![request, content];
        let info: *mut Object = msg_send![content, userInfo];
        let space: *mut Object = msg_send![info, objectForKey: nsstring("space")];
        let chat: *mut Object = msg_send![info, objectForKey: nsstring("chat")];
        let tag: *mut Object = msg_send![info, objectForKey: nsstring("tag")];
        let side: *mut Object = msg_send![info, objectForKey: nsstring("side")];
        let (space, chat, tag, side) = (string(space), string(chat), string(tag), string(side));
        let action = string(msg_send![response, actionIdentifier]);
        // A reply's words, when the action was a text field (`UNTextInputNotificationResponse`).
        let typed: bool = msg_send![response, respondsToSelector: sel!(userText)];
        let reply = if typed { string(msg_send![response, userText]) } else { String::new() };
        let plain = action.is_empty() || action == DEFAULT_ACTION;
        if action != DISMISS_ACTION
            && (!plain || !space.is_empty() || !chat.is_empty())
        {
            let _ = CLICKED.0.try_send((space, chat, action, reply, tag, side));
        }
        (*(handler as *mut Block<(), ()>)).call(());
    }
}

/// What a notification carries beyond its words, all left out unless asked for (`notifications.post`): a sound (`true`
/// for the system's, or a name in /System/Library/Sounds), a thread that groups it with others, how much it may
/// interrupt ("passive" or "active"), buttons and a reply field, and a tag the answer comes back with.
#[derive(Clone, Default)]
struct Extra {
    sound: Option<String>,
    thread: Option<String>,
    level: Option<usize>,
    actions: Vec<(String, String, bool, bool)>,
    tag: Option<String>,
    /// The side whose brain sent it, which its answer comes back with.
    side: String,
}

impl Extra {
    fn of(item: &Value) -> Self {
        let text = |key: &str| item[key].as_str().filter(|text| !text.is_empty()).map(|text| text.chars().take(120).collect::<String>());
        let sound = match &item["sound"] {
            Value::Bool(true) => Some(String::new()),
            Value::String(name) if !name.is_empty() && !name.contains(['/', '\\']) => Some(name.clone()),
            _ => None,
        };
        // `UNNotificationInterruptionLevel`: passive 0, active 1. Time sensitive needs an entitlement the app has not.
        let level = match item["level"].as_str() {
            Some("passive") => Some(0),
            Some("active") => Some(1),
            _ => None,
        };
        let actions = item["actions"]
            .as_array()
            .into_iter()
            .flatten()
            .take(4)
            .filter_map(|action| {
                let id = action["id"].as_str().filter(|id| !id.is_empty())?.chars().take(60).collect::<String>();
                let title = action["title"].as_str()?.chars().take(40).collect::<String>();
                Some((id, title, action["reply"].as_bool() == Some(true), action["destructive"].as_bool() == Some(true)))
            })
            .collect();
        Self { sound, thread: text("thread"), level, actions, tag: text("tag"), side: String::new() }
    }

    /// The category its buttons are registered under: one per set of buttons, named by them.
    fn category(&self) -> Option<String> {
        if self.actions.is_empty() {
            return None;
        }
        use std::hash::{Hash, Hasher};
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        self.actions.hash(&mut hasher);
        Some(format!("spaces-{:016x}", hasher.finish()))
    }
}

/// The categories registered so far: the system keeps only the last set it was given, so each is given again.
static CATEGORIES: std::sync::Mutex<Vec<(String, Vec<(String, String, bool, bool)>)>> = std::sync::Mutex::new(Vec::new());

/// Registers the category of a notification's buttons, once.
unsafe fn register(category: &str, actions: &[(String, String, bool, bool)]) {
    let mut known = CATEGORIES.lock().unwrap();
    if known.iter().any(|(name, _)| name == category) {
        return;
    }
    known.push((category.to_owned(), actions.to_vec()));
    unsafe {
        let set: *mut Object = msg_send![class!(NSMutableSet), set];
        for (name, actions) in known.iter() {
            let list: *mut Object = msg_send![class!(NSMutableArray), array];
            for (id, title, reply, destructive) in actions {
                // `UNNotificationActionOptionDestructive` 2, `…Foreground` 4: a reply stays in the background.
                let options: usize = if *destructive { 2 } else { 0 };
                let action: *mut Object = if *reply {
                    msg_send![class!(UNTextInputNotificationAction), actionWithIdentifier: nsstring(id) title: nsstring(title) options: options textInputButtonTitle: nsstring(title) textInputPlaceholder: nsstring("")]
                } else {
                    msg_send![class!(UNNotificationAction), actionWithIdentifier: nsstring(id) title: nsstring(title) options: options]
                };
                let _: () = msg_send![list, addObject: action];
            }
            let none: *mut Object = msg_send![class!(NSArray), array];
            let category: *mut Object = msg_send![class!(UNNotificationCategory), categoryWithIdentifier: nsstring(name) actions: list intentIdentifiers: none options: 0usize];
            let _: () = msg_send![set, addObject: category];
        }
        let center: *mut Object = msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
        let _: () = msg_send![center, setNotificationCategories: set];
    }
}

/// Posts one notification. `title` is the space's name, `subtitle` what happened, `body` more of it. The first asks
/// whether the app may notify; once the person has answered, asking again only answers what they said.
unsafe fn post(space: &str, chat: &str, title: &str, subtitle: &str, body: &str, extra: Extra) {
    let (space, chat, title, subtitle, body) = (space.to_owned(), chat.to_owned(), title.to_owned(), subtitle.to_owned(), body.to_owned());
    let asked = ConcreteBlock::new(move |_granted: bool, _error: *mut Object| {
        // SAFETY: the notification center is safe to use from the thread the answer comes on.
        unsafe { add(&space, &chat, &title, &subtitle, &body, &extra) };
        check();
    })
    .copy();
    // SAFETY: the notification center of an app bundle.
    unsafe {
        let center: *mut Object = msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
        let _: () = msg_send![center, requestAuthorizationWithOptions: ASK completionHandler: &*asked];
    }
}

/// Adds the notification to the system's, which shows it if the person allowed it.
unsafe fn add(space: &str, chat: &str, title: &str, subtitle: &str, body: &str, extra: &Extra) {
    unsafe {
        let content: *mut Object = msg_send![class!(UNMutableNotificationContent), new];
        let _: () = msg_send![content, setTitle: nsstring(title)];
        let _: () = msg_send![content, setSubtitle: nsstring(subtitle)];
        let _: () = msg_send![content, setBody: nsstring(body)];
        if let Some(sound) = &extra.sound {
            let sound: *mut Object = if sound.is_empty() {
                msg_send![class!(UNNotificationSound), defaultSound]
            } else {
                msg_send![class!(UNNotificationSound), soundNamed: nsstring(sound)]
            };
            let _: () = msg_send![content, setSound: sound];
        }
        if let Some(thread) = &extra.thread {
            let _: () = msg_send![content, setThreadIdentifier: nsstring(thread)];
        }
        if let Some(level) = extra.level {
            let _: () = msg_send![content, setInterruptionLevel: level];
        }
        if let Some(category) = extra.category() {
            register(&category, &extra.actions);
            let _: () = msg_send![content, setCategoryIdentifier: nsstring(&category)];
        }
        let info: *mut Object = msg_send![class!(NSMutableDictionary), dictionary];
        let _: () = msg_send![info, setObject: nsstring(space) forKey: nsstring("space")];
        let _: () = msg_send![info, setObject: nsstring(chat) forKey: nsstring("chat")];
        let _: () = msg_send![info, setObject: nsstring(extra.tag.as_deref().unwrap_or_default()) forKey: nsstring("tag")];
        let _: () = msg_send![info, setObject: nsstring(&extra.side) forKey: nsstring("side")];
        let _: () = msg_send![content, setUserInfo: info];
        let uuid: *mut Object = msg_send![class!(NSUUID), UUID];
        let identifier: *mut Object = msg_send![uuid, UUIDString];
        let nil: *mut Object = std::ptr::null_mut();
        let request: *mut Object = msg_send![class!(UNNotificationRequest), requestWithIdentifier: identifier content: content trigger: nil];
        let _: () = msg_send![content, release];
        let center: *mut Object = msg_send![class!(UNUserNotificationCenter), currentNotificationCenter];
        let added = ConcreteBlock::new(|error: *mut Object| {
            if !error.is_null() {
                let description: *mut Object = msg_send![error, localizedDescription];
                tracing::warn!("could not notify: {}", string(description));
            }
        })
        .copy();
        let _: () = msg_send![center, addNotificationRequest: request withCompletionHandler: &*added];
    }
}

#[cfg(test)]
mod tests {
    use super::aimed_at;
    use serde_json::json;

    #[test]
    fn a_device_shows_only_what_is_aimed_at_it() {
        assert!(!aimed_at(&json!({ "title": "plain" }), "phone-1"), "a plain notification stays the brain's computer's, as before");
        assert!(aimed_at(&json!({ "device": "phone-1" }), "phone-1"));
        assert!(!aimed_at(&json!({ "device": "phone-2" }), "phone-1"));
        assert!(!aimed_at(&json!({ "device": "host" }), "phone-1"));
        assert!(aimed_at(&json!({ "device": "all" }), "phone-1"));
        assert!(!aimed_at(&json!({ "device": "all", "except": ["phone-1"] }), "phone-1"));
        assert!(!aimed_at(&json!({ "device": "phone-1" }), ""), "a window that does not know its id shows nothing");
    }
}
