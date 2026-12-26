//! Pushes for this iPhone while its app is closed: the phone side of the Spaces push gateway (`push/` and
//! `seed/brain/push.mjs`).
//!
//! At each start the app asks iOS for its APNs device token. With it, and with a sealing key it makes once and keeps in
//! the keychain group it shares with its notification extension (`ios/notify/`), it calls `push.register { token,
//! sandbox, key }` on the chosen computer. That Mac registers the token at the gateway and from then on seals every
//! notification aimed at this phone with the key, while the phone is not connected. Apple wakes the extension, which
//! opens the sealed words and shows them; Apple and the gateway carry only "Spaces · Something new" and bytes.
//!
//! The token arrives through the app delegate (`application:didRegisterForRemoteNotificationsWithDeviceToken:`), which
//! gpui-ios's delegate class does not have: it is added to that class at run time, before the request.

#[cfg(target_os = "ios")]
pub use ios::{chosen, register, start};

#[cfg(not(target_os = "ios"))]
#[allow(dead_code)]
pub fn start() {}

/// The keychain group the app and its extension share, and the item the key is kept under. The extension reads the
/// same (`ios/notify/main.swift`).
pub const GROUP: &str = "SZZ5WBV4PY.app.usespaces.shared";
pub const SERVICE: &str = "app.usespaces.push";
pub const ACCOUNT: &str = "seal-locked";
/// Where the key was kept before it was kept readable while the phone is locked (moved once, `ios::key`).
pub const OLD_ACCOUNT: &str = "seal";

// The same optimized binary can be signed for either APNs service. Unknown is not production.
#[cfg(any(test, target_os = "ios"))]
fn sandbox(environment: &str) -> Option<bool> {
    match environment {
        "development" => Some(true),
        "production" => Some(false),
        _ => None,
    }
}

#[test]
fn push_service_follows_signing_not_optimization() {
    assert_eq!(sandbox("development"), Some(true));
    assert_eq!(sandbox("production"), Some(false));
    assert_eq!(sandbox(""), None);
    assert_eq!(sandbox("debug"), None);
}

#[cfg(target_os = "ios")]
mod ios {
    use std::ffi::c_void;
    use std::sync::OnceLock;

    use base64::Engine as _;
    use objc::{
        class, msg_send,
        runtime::{Class, Object, Sel},
        sel, sel_impl,
    };
    use objc2_foundation::{NSBundle, NSString};
    use security_framework::access_control::{ProtectionMode, SecAccessControl};
    use security_framework::passwords::{PasswordOptions, delete_generic_password_options, generic_password, set_generic_password_options};
    use serde_json::json;

    /// The token, as hex, once iOS gave it.
    static TOKEN: OnceLock<(String, bool)> = OnceLock::new();

    #[link(name = "UIKit", kind = "framework")]
    unsafe extern "C" {}

    unsafe extern "C" {
        fn class_addMethod(class: *const Class, name: Sel, imp: *const c_void, types: *const std::ffi::c_char) -> bool;
    }

    /// Adds the token's callbacks to the app delegate and asks iOS for a token. Call once the app runs.
    pub fn start() {
        crate::notify::early();
        let Some(delegate) = Class::get("GPUIIosAppDelegate") else {
            tracing::warn!("push: no app delegate class");
            return;
        };
        // SAFETY: the signatures are those of UIApplicationDelegate: (self, _cmd, UIApplication*, NSData* | NSError*).
        unsafe {
            class_addMethod(
                delegate,
                sel!(application:didRegisterForRemoteNotificationsWithDeviceToken:),
                registered as extern "C" fn(&Object, Sel, *mut Object, *mut Object) as *const c_void,
                c"v@:@@".as_ptr(),
            );
            class_addMethod(
                delegate,
                sel!(application:didFailToRegisterForRemoteNotificationsWithError:),
                failed as extern "C" fn(&Object, Sel, *mut Object, *mut Object) as *const c_void,
                c"v@:@@".as_ptr(),
            );
            let app: *mut Object = msg_send![class!(UIApplication), sharedApplication];
            let _: () = msg_send![app, registerForRemoteNotifications];
        }
    }

    // The signing step copies aps-environment into the signed app plist, then checks the final signature.
    fn signed_environment() -> Option<bool> {
        let info = NSBundle::mainBundle().infoDictionary()?;
        let value = info.objectForKey(&NSString::from_str("SpacesPushEnvironment"))?;
        super::sandbox(&value.downcast::<NSString>().ok()?.to_string())
    }

    extern "C" fn registered(_: &Object, _: Sel, _app: *mut Object, token: *mut Object) {
        let Some(sandbox) = signed_environment() else {
            tracing::warn!("push: missing or invalid signed environment; not registering");
            return;
        };
        // SAFETY: an NSData the system hands for this call.
        let bytes = unsafe {
            let length: usize = msg_send![token, length];
            let data: *const u8 = msg_send![token, bytes];
            if data.is_null() { Vec::new() } else { std::slice::from_raw_parts(data, length).to_vec() }
        };
        let hex: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        tracing::info!("push: a token from Apple ({} bytes)", bytes.len());
        if TOKEN.set((hex, sandbox)).is_ok() { register(); }
    }

    extern "C" fn failed(_: &Object, _: Sel, _app: *mut Object, error: *mut Object) {
        // SAFETY: an NSError the system hands for this call.
        let text = unsafe {
            let description: *mut Object = msg_send![error, localizedDescription];
            let utf8: *const std::ffi::c_char = msg_send![description, UTF8String];
            if utf8.is_null() { String::new() } else { std::ffi::CStr::from_ptr(utf8).to_string_lossy().into_owned() }
        };
        tracing::warn!("push: no token from Apple: {text}");
    }

    /// The sealing key, made once and kept where the extension reads it.
    ///
    /// Kept readable after the first unlock, not only while unlocked: the extension opens pushes that arrive on a
    /// locked phone, and an item of the default class (when unlocked) cannot be read then, so those showed Apple's own
    /// "Spaces · Something new" (2026-12-11). A key kept before that (account `seal`) is moved once to the account
    /// `seal-locked` with the new class; the extension reads that one first.
    fn key() -> Option<String> {
        let at = |account: &str| {
            let mut options = PasswordOptions::new_generic_password(super::SERVICE, account);
            options.set_access_group(super::GROUP);
            options
        };
        let encode = |bytes: &[u8]| base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(bytes);
        if let Ok(bytes) = generic_password(at(super::ACCOUNT)) {
            if bytes.len() == 32 {
                return Some(encode(&bytes));
            }
        }
        // The key from before, if there is one, so the Macs that have it keep working; else a new one.
        let bytes = match generic_password(at(super::OLD_ACCOUNT)) {
            Ok(bytes) if bytes.len() == 32 => bytes,
            _ => {
                let mut bytes = vec![0u8; 32];
                ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut bytes).ok()?;
                bytes
            }
        };
        let mut stored = at(super::ACCOUNT);
        stored.set_access_control(SecAccessControl::create_with_protection(Some(ProtectionMode::AccessibleAfterFirstUnlockThisDeviceOnly), 0).ok()?);
        if let Err(error) = set_generic_password_options(&bytes, stored) {
            tracing::warn!("push: could not keep the key: {error}");
            return None;
        }
        let _ = delete_generic_password_options(at(super::OLD_ACCOUNT));
        Some(encode(&bytes))
    }

    /// Previously registered computers can still send an alert. The extension leaves its
    /// contents sealed from view unless its destination matches the current selection.
    pub fn chosen(device: Option<&str>) {
        let mut options = PasswordOptions::new_generic_password(super::SERVICE, "selected-device");
        options.set_access_group(super::GROUP);
        if let Ok(access) = SecAccessControl::create_with_protection(Some(ProtectionMode::AccessibleAfterFirstUnlockThisDeviceOnly), 0) {
            options.set_access_control(access);
        }
        if let Err(error) = set_generic_password_options(device.unwrap_or("-").as_bytes(), options) {
            tracing::warn!("push: could not record the selected computer: {error}");
        }
    }

    /// Either the token or the link can arrive first. Retry on the next authenticated session.
    pub fn register() {
        let Some((token, sandbox)) = TOKEN.get() else { return };
        let Some(side) = crate::sides::shown().filter(|s| s.device.is_some() && s.brain.connected()) else { return };
        std::thread::spawn(move || {
            let Some(key) = key() else { return };
            if !side.shown() { return; }
            let call = side.brain.call("push.register", json!({ "token": token, "sandbox": sandbox, "key": key }));
            if let Err(error) = pollster::block_on(call) {
                tracing::warn!("push: {} did not take the token: {error}", side.id);
            }
        });
    }
}
