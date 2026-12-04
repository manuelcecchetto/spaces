//! The Apple Watch's way to the Mac: through this iPhone app.
//!
//! The watch app (`watch/`) is a companion of this one. It never reaches the Mac itself (a watch app may not keep a raw
//! socket, and on its own LTE it has no Tailscale): it sends its requests to the iPhone over Apple's WatchConnectivity
//! link, and this file passes each one on to the Mac over the connection the phone already keeps (`remote.rs`,
//! `brain.rs`), and sends the answer back. So the watch reaches the Mac wherever the phone does.
//!
//! Two kinds of message, each a dictionary with one string, `json`:
//! - `sendMessage:replyHandler:`: a request `{ method, params }`, answered with `{ result }` or `{ error }`. iOS wakes
//!   this app in the background for it when the watch asks.
//! - `transferUserInfo:`: a request the watch could not send at once (a workout recorded while the phone was away),
//!   queued by the system and delivered here once the two meet again; it has no answer.
//!
//! The requests run as this phone on the Mac (its device id), as the window's own do.

#[cfg(target_os = "ios")]
pub use ios::start;

#[cfg(not(target_os = "ios"))]
#[allow(dead_code)]
pub fn start() {}

/// The methods a watch may ask the Mac for: the `watch.*` methods the app gives it (the person's own
/// `brain/watch.mjs`: its spaces, their glances, asking an agent), and adding to and reading the data.
const ALLOWED: [&str; 2] = ["data.add", "data.get"];

fn allowed(method: &str) -> bool {
    ALLOWED.contains(&method) || method.strip_prefix("watch.").is_some_and(|rest| !rest.is_empty() && rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

/// Runs one request of the watch on the Mac this phone is paired with, and gives the answer as JSON text.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn relay(text: &str) -> String {
    let answer = (|| -> Result<serde_json::Value, String> {
        let request: serde_json::Value = serde_json::from_str(text).map_err(|error| format!("not a request: {error}"))?;
        let method = request["method"].as_str().ok_or("a request names its method")?;
        if !allowed(method) {
            return Err(format!("a watch may not ask for {method}"));
        }
        let side = crate::sides::all().into_iter().find(|side| !side.here).ok_or("this iPhone is not paired with a Mac yet")?;
        pollster::block_on(side.brain.call(method, request["params"].clone()))
    })();
    match answer {
        Ok(result) => serde_json::json!({ "result": result }).to_string(),
        Err(error) => serde_json::json!({ "error": error }).to_string(),
    }
}

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::{CStr, c_char};
    use std::ptr::NonNull;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObject};
    use objc2::{AllocAnyThread, define_class, msg_send};
    use objc2_foundation::{NSObjectProtocol, NSString};

    #[link(name = "WatchConnectivity", kind = "framework")]
    unsafe extern "C" {}

    /// The `json` string of a message, or nothing.
    unsafe fn text_of(message: &AnyObject) -> Option<String> {
        let key = NSString::from_str("json");
        let value: Option<Retained<AnyObject>> = unsafe { msg_send![message, objectForKey: &*key] };
        let value = value?;
        let bytes: *const c_char = unsafe { msg_send![&*value, UTF8String] };
        (!bytes.is_null()).then(|| unsafe { CStr::from_ptr(bytes) }.to_string_lossy().into_owned())
    }

    fn message_of(text: &str) -> Retained<AnyObject> {
        let key = NSString::from_str("json");
        let value = NSString::from_str(text);
        let class = AnyClass::get(c"NSDictionary").expect("Foundation");
        unsafe { msg_send![class, dictionaryWithObject: &*value, forKey: &*key] }
    }

    /// The reply handler WatchConnectivity gives, carried to the thread that waits for the Mac. The block is copied
    /// (retained) and called once, from any thread, as the framework allows.
    struct Reply(block2::RcBlock<dyn Fn(NonNull<AnyObject>)>);
    // SAFETY: WatchConnectivity's reply handler may be called from any thread; it is called once and then dropped.
    unsafe impl Send for Reply {}

    impl Reply {
        /// Taking `self` whole keeps the closure that calls it from capturing only the block, which is not `Send`.
        fn send(self, answer: &AnyObject) {
            self.0.call((NonNull::from(answer),));
        }
    }

    define_class!(
        /// WCSessionDelegate. Its calls come on a queue of the framework's, never the main thread.
        #[unsafe(super(NSObject))]
        #[name = "SpacesWatchLink"]
        struct Link;

        unsafe impl NSObjectProtocol for Link {}

        impl Link {
            #[unsafe(method(session:activationDidCompleteWithState:error:))]
            fn activated(&self, _session: &AnyObject, state: isize, error: Option<&AnyObject>) {
                if error.is_some() || state != 2 {
                    eprintln!("the watch link did not activate (state {state})");
                }
            }

            #[unsafe(method(sessionDidBecomeInactive:))]
            fn inactive(&self, _session: &AnyObject) {}

            /// Another watch was paired with this phone: the session is activated again for it.
            #[unsafe(method(sessionDidDeactivate:))]
            fn deactivated(&self, session: &AnyObject) {
                unsafe {
                    let _: () = msg_send![session, activateSession];
                }
            }

            #[unsafe(method(session:didReceiveMessage:replyHandler:))]
            fn asked(&self, _session: &AnyObject, message: &AnyObject, reply: &block2::DynBlock<dyn Fn(NonNull<AnyObject>)>) {
                let text = unsafe { text_of(message) }.unwrap_or_default();
                let reply = Reply(reply.copy());
                // The Mac may take a while: the framework's queue is not held for it.
                std::thread::spawn(move || {
                    let answer = message_of(&super::relay(&text));
                    reply.send(&answer);
                });
            }

            #[unsafe(method(session:didReceiveUserInfo:))]
            fn queued(&self, _session: &AnyObject, info: &AnyObject) {
                let Some(text) = (unsafe { text_of(info) }) else { return };
                std::thread::spawn(move || {
                    let answer = super::relay(&text);
                    if answer.starts_with("{\"error\"") {
                        eprintln!("a queued request of the watch failed: {answer}");
                    }
                });
            }
        }
    );

    /// Activates the watch link, once, at launch: iOS delivers what the watch sent only to an app that did.
    pub fn start() {
        let Some(class) = AnyClass::get(c"WCSession") else { return };
        let supported: bool = unsafe { msg_send![class, isSupported] };
        if !supported {
            return;
        }
        let link: Retained<Link> = unsafe { msg_send![Link::alloc(), init] };
        unsafe {
            let session: Retained<AnyObject> = msg_send![class, defaultSession];
            let _: () = msg_send![&*session, setDelegate: &*link];
            let _: () = msg_send![&*session, activateSession];
        }
        // The session holds its delegate weakly: this one lives as long as the app.
        std::mem::forget(link);
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_watch_asks_only_for_its_methods() {
        assert!(super::allowed("watch.home"));
        assert!(super::allowed("watch.ask"));
        assert!(super::allowed("data.add"));
        assert!(!super::allowed("watch."));
        assert!(!super::allowed("watch.x.y"));
        assert!(!super::allowed("chat.send"));
        assert!(!super::allowed("secrets.set"));
    }
}
