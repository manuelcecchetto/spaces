//! What a phone's system offers a script beyond its window: showing a file (QuickLook), handing files or words to
//! another app (the share sheet), a tap of the Taptic Engine, and where the phone is (CoreLocation).
//!
//! Each is a primitive with no opinion, reached from `host` (`theme.rs`): `host.open` on a phone previews (`local.rs`
//! sends it here, since GPUI's `open_with_system` does nothing on iOS), `host.reveal` offers the share sheet (a phone
//! has no Finder: Save to Files is in it), and `host.share`, `host.haptic`, `host.location` are the rest. Nothing runs
//! unless a script calls it. The frameworks are reached by class name and `msg_send!`, as PHPicker is in `photos.rs`.
//! Location asks the person once, with `NSLocationWhenInUseUsageDescription` (ios/Info.plist), and only while the app
//! is in use: no background location.

/// Where the phone is, once: latitude and longitude in degrees, accuracy and altitude in metres, and when (ms).
#[derive(Clone, Copy, Debug)]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub struct Place {
    pub latitude: f64,
    pub longitude: f64,
    pub accuracy: f64,
    pub altitude: f64,
    pub at: f64,
}

/// What a share sheet ended with: whether something was done, and by which activity (the system's name for it).
pub type Shared = (bool, Option<String>);

/// The kinds of tap `host.haptic` plays: the impacts, the notifications and the selection tick of UIKit.
pub const HAPTICS: [&str; 9] = ["light", "medium", "heavy", "soft", "rigid", "success", "warning", "error", "selection"];

#[cfg(target_os = "ios")]
pub use ios::{haptic, locate, preview, share};

/// A desktop opens a file in its own app (`local.rs`): this is never called there.
#[cfg(not(target_os = "ios"))]
#[allow(dead_code)]
pub fn preview(_path: std::path::PathBuf) -> Result<(), String> {
    Err("preview is for a phone".into())
}

#[cfg(not(target_os = "ios"))]
pub fn share(_files: Vec<std::path::PathBuf>, _text: Option<String>, _url: Option<String>, _at: Option<[f64; 4]>) -> Result<async_channel::Receiver<Shared>, String> {
    Err("host.share is for a phone".into())
}

/// A Mac has no Taptic Engine a script can play: nothing happens, and it says so.
#[cfg(not(target_os = "ios"))]
pub fn haptic(kind: &str) -> Result<bool, String> {
    if !HAPTICS.contains(&kind) {
        return Err(format!("host.haptic plays one of {}", HAPTICS.join(", ")));
    }
    Ok(false)
}

#[cfg(not(target_os = "ios"))]
pub fn locate() -> Result<async_channel::Receiver<Result<Place, String>>, String> {
    Err("host.location is for a phone".into())
}

#[cfg(target_os = "ios")]
mod ios {
    use std::cell::RefCell;

    use objc2::encode::{Encode, Encoding};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObject};
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
    use objc2_foundation::{NSArray, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL};
    use objc2_ui_kit::{UIApplication, UIViewController, UIWindowScene};

    use super::{HAPTICS, Place, Shared};

    #[link(name = "QuickLook", kind = "framework")]
    unsafe extern "C" {}
    #[link(name = "CoreLocation", kind = "framework")]
    unsafe extern "C" {}

    fn class(name: &std::ffi::CStr) -> Result<&'static AnyClass, String> {
        AnyClass::get(name).ok_or_else(|| format!("{} is not on this iPhone", name.to_string_lossy()))
    }

    /// The view controller on top, as in `photos.rs`: what a sheet is presented from.
    fn top(mtm: MainThreadMarker) -> Option<Retained<UIViewController>> {
        let scenes = UIApplication::sharedApplication(mtm).connectedScenes();
        let window = scenes
            .iter()
            .filter_map(|scene| scene.downcast::<UIWindowScene>().ok())
            .find_map(|scene| scene.keyWindow().or_else(|| scene.windows().firstObject()))?;
        let mut top = window.rootViewController()?;
        while let Some(next) = top.presentedViewController() {
            top = next;
        }
        Some(top)
    }

    // ---- QuickLook -------------------------------------------------------------------------------------------

    struct Items {
        urls: Vec<Retained<NSURL>>,
    }

    define_class!(
        /// QLPreviewControllerDataSource: the files a preview shows.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "SpacesPreviewSource"]
        #[ivars = Items]
        struct Source;

        unsafe impl NSObjectProtocol for Source {}

        impl Source {
            #[unsafe(method(numberOfPreviewItemsInPreviewController:))]
            fn count(&self, _controller: &AnyObject) -> isize {
                self.ivars().urls.len() as isize
            }

            #[unsafe(method(previewController:previewItemAtIndex:))]
            fn item(&self, _controller: &AnyObject, index: isize) -> *mut AnyObject {
                // NSURL is a QLPreviewItem.
                self.ivars().urls.get(index as usize).map_or(std::ptr::null_mut(), |url| Retained::as_ptr(url) as *mut AnyObject)
            }
        }
    );

    thread_local! {
        /// The data source of the preview on screen, which QuickLook holds weakly.
        static PREVIEWING: RefCell<Option<Retained<Source>>> = const { RefCell::new(None) };
        /// The share sheet's answer and the location request under way, held while they are.
        static LOCATING: RefCell<Option<(Retained<AnyObject>, Retained<Locator>)>> = const { RefCell::new(None) };
    }

    /// Shows a file of this phone in QuickLook, over the app: a PDF, a picture, a document, with the system's own
    /// share button in its bar. What QuickLook cannot show is offered to share instead.
    pub fn preview(path: std::path::PathBuf) -> Result<(), String> {
        let mtm = MainThreadMarker::new().ok_or("a preview opens from the main thread")?;
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        let can: bool = unsafe { msg_send![class(c"QLPreviewController")?, canPreviewItem: &*url] };
        if !can {
            return share(vec![path], None, None, None).map(drop);
        }
        let top = top(mtm).ok_or("there is no window to show the file over")?;
        let source = Source::alloc(mtm).set_ivars(Items { urls: vec![url] });
        let source: Retained<Source> = unsafe { msg_send![super(source), init] };
        unsafe {
            let controller: Retained<UIViewController> = msg_send![class(c"QLPreviewController")?, new];
            let _: () = msg_send![&*controller, setDataSource: &*source];
            PREVIEWING.with(|slot| slot.replace(Some(source)));
            top.presentViewController_animated_completion(&controller, true, None);
        }
        Ok(())
    }

    // ---- The share sheet -------------------------------------------------------------------------------------

    /// Offers files (paths on this phone), words and an address to the other apps and to Save to Files. `at` is the
    /// element it comes from in the window's points, where an iPad's popover points; a phone shows a sheet.
    pub fn share(
        files: Vec<std::path::PathBuf>,
        text: Option<String>,
        url: Option<String>,
        at: Option<[f64; 4]>,
    ) -> Result<async_channel::Receiver<Shared>, String> {
        let mtm = MainThreadMarker::new().ok_or("the share sheet opens from the main thread")?;
        let mut items: Vec<Retained<AnyObject>> = Vec::new();
        if let Some(text) = text.filter(|text| !text.is_empty()) {
            items.push(Retained::into_super(Retained::into_super(NSString::from_str(&text))));
        }
        if let Some(url) = url.and_then(|url| NSURL::URLWithString(&NSString::from_str(&url))) {
            items.push(Retained::into_super(Retained::into_super(url)));
        }
        for file in files.into_iter().filter(|file| file.is_file()) {
            items.push(Retained::into_super(Retained::into_super(NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy())))));
        }
        if items.is_empty() {
            return Err("host.share needs a file that exists, words or an address".into());
        }
        let top = top(mtm).ok_or("there is no window to show the share sheet over")?;
        let (reply, shared) = async_channel::bounded(1);
        unsafe {
            let list = NSArray::from_retained_slice(&items);
            let nothing: Option<&AnyObject> = None;
            let sheet: Retained<UIViewController> =
                msg_send![msg_send![class(c"UIActivityViewController")?, alloc], initWithActivityItems: &*list, applicationActivities: nothing];
            let done = block2::RcBlock::new(move |activity: *mut NSString, completed: objc2::runtime::Bool, _items: *mut AnyObject, _error: *mut AnyObject| {
                let activity = activity.as_ref().map(|activity| activity.to_string());
                drop(reply.try_send((completed.as_bool(), activity)));
            });
            let _: () = msg_send![&*sheet, setCompletionWithItemsHandler: &*done];
            // An iPad shows it as a popover, which must point at something: the element, else the middle.
            let popover: Option<Retained<AnyObject>> = msg_send![&*sheet, popoverPresentationController];
            if let (Some(popover), Some(view)) = (popover, top.view()) {
                let bounds = view.bounds();
                let [x, y, width, height] = at.unwrap_or([bounds.size.width / 2., bounds.size.height / 2., 1., 1.]);
                let _: () = msg_send![&*popover, setSourceView: &*view];
                let _: () = msg_send![&*popover, setSourceRect: NSRect::new(NSPoint::new(x, y), NSSize::new(width, height))];
            }
            top.presentViewController_animated_completion(&sheet, true, None);
        }
        Ok(shared)
    }

    // ---- Haptics ---------------------------------------------------------------------------------------------

    /// Plays one tap: an impact ("light", "medium", "heavy", "soft", "rigid"), a notification ("success",
    /// "warning", "error") or the selection tick. True when it was played (a phone without a Taptic Engine, and the
    /// simulator, play nothing and say nothing).
    pub fn haptic(kind: &str) -> Result<bool, String> {
        let _mtm = MainThreadMarker::new().ok_or("a haptic plays from the main thread")?;
        let at = HAPTICS.iter().position(|one| *one == kind).ok_or_else(|| format!("host.haptic plays one of {}", HAPTICS.join(", ")))?;
        unsafe {
            match at {
                0..=4 => {
                    // UIImpactFeedbackStyle: light 0, medium 1, heavy 2, soft 3, rigid 4.
                    let generator: Retained<AnyObject> = msg_send![msg_send![class(c"UIImpactFeedbackGenerator")?, alloc], initWithStyle: at as isize];
                    let _: () = msg_send![&*generator, impactOccurred];
                }
                5..=7 => {
                    // UINotificationFeedbackType: success 0, warning 1, error 2.
                    let generator: Retained<AnyObject> = msg_send![class(c"UINotificationFeedbackGenerator")?, new];
                    let _: () = msg_send![&*generator, notificationOccurred: (at - 5) as isize];
                }
                _ => {
                    let generator: Retained<AnyObject> = msg_send![class(c"UISelectionFeedbackGenerator")?, new];
                    let _: () = msg_send![&*generator, selectionChanged];
                }
            }
        }
        Ok(true)
    }

    // ---- Location --------------------------------------------------------------------------------------------

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Coordinate {
        latitude: f64,
        longitude: f64,
    }

    // SAFETY: CLLocationCoordinate2D is two doubles.
    unsafe impl Encode for Coordinate {
        const ENCODING: Encoding = Encoding::Struct("CLLocationCoordinate2D", &[f64::ENCODING, f64::ENCODING]);
    }

    struct Asked {
        reply: async_channel::Sender<Result<Place, String>>,
    }

    define_class!(
        /// CLLocationManagerDelegate, for one answer.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "SpacesLocator"]
        #[ivars = Asked]
        struct Locator;

        unsafe impl NSObjectProtocol for Locator {}

        impl Locator {
            #[unsafe(method(locationManagerDidChangeAuthorization:))]
            fn authorized(&self, manager: &AnyObject) {
                match unsafe { status(manager) } {
                    // Not asked yet: the system's question is on screen, and this is told again when it is answered.
                    0 => {}
                    3 | 4 => unsafe {
                        let _: () = msg_send![manager, requestLocation];
                    },
                    _ => finish(Err("Spaces may not use this iPhone's location. Allow it in Settings › Spaces › Location.".into())),
                }
            }

            #[unsafe(method(locationManager:didUpdateLocations:))]
            fn located(&self, _manager: &AnyObject, locations: &NSArray<AnyObject>) {
                let Some(location) = locations.lastObject() else { return };
                let place = unsafe {
                    let coordinate: Coordinate = msg_send![&*location, coordinate];
                    let accuracy: f64 = msg_send![&*location, horizontalAccuracy];
                    let altitude: f64 = msg_send![&*location, altitude];
                    let date: Retained<AnyObject> = msg_send![&*location, timestamp];
                    let seconds: f64 = msg_send![&*date, timeIntervalSince1970];
                    Place { latitude: coordinate.latitude, longitude: coordinate.longitude, accuracy, altitude, at: seconds * 1000. }
                };
                finish(Ok(place));
            }

            #[unsafe(method(locationManager:didFailWithError:))]
            fn failed(&self, _manager: &AnyObject, error: &AnyObject) {
                let words: Option<Retained<NSString>> = unsafe { msg_send![error, localizedDescription] };
                finish(Err(words.map_or_else(|| "The location could not be found.".to_owned(), |words| words.to_string())));
            }
        }
    );

    /// CLAuthorizationStatus: not determined 0, restricted 1, denied 2, always 3, when in use 4.
    unsafe fn status(manager: &AnyObject) -> i32 {
        unsafe { msg_send![manager, authorizationStatus] }
    }

    fn finish(answer: Result<Place, String>) {
        if let Some((_, locator)) = LOCATING.with(|slot| slot.borrow_mut().take()) {
            drop(locator.ivars().reply.try_send(answer));
        }
    }

    /// Where the phone is, once, asking the person the first time (while in use only).
    pub fn locate() -> Result<async_channel::Receiver<Result<Place, String>>, String> {
        let mtm = MainThreadMarker::new().ok_or("the location is asked from the main thread")?;
        let (reply, answer) = async_channel::bounded(1);
        // A second ask while one is under way ends the first with an error, so neither waits for ever.
        finish(Err("A newer location was asked for.".into()));
        let locator = Locator::alloc(mtm).set_ivars(Asked { reply });
        let locator: Retained<Locator> = unsafe { msg_send![super(locator), init] };
        unsafe {
            let manager: Retained<AnyObject> = msg_send![class(c"CLLocationManager")?, new];
            let _: () = msg_send![&*manager, setDelegate: &*locator];
            LOCATING.with(|slot| slot.replace(Some((manager.clone(), locator))));
            match status(&manager) {
                0 => {
                    let _: () = msg_send![&*manager, requestWhenInUseAuthorization];
                }
                // The delegate is also told the status at once when it is set, which asks for the place then.
                _ => {}
            }
        }
        Ok(answer)
    }
}
