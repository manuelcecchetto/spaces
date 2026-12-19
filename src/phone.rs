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
pub use ios::{haptic, locate, preview, share, tab_bar, tab_bar_shows};

/// One tab of the system's tab bar (`host.tabBar`): what a press on it posts back, its words and its SF Symbol.
#[derive(Clone, Debug, PartialEq, serde::Deserialize)]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub struct Tab {
    pub id: String,
    pub label: String,
    #[serde(default)]
    pub symbol: Option<String>,
    /// The app's own icon instead of an SF Symbol: a path the window's assets know (`icons/house.svg`, or a space's
    /// `spaces/work/icon.svg`), drawn as a template iOS tints like its own symbols.
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub badge: Option<String>,
}

/// What a script asks of the system's tab bar: its tabs, the chosen one, and whether it is shown.
#[derive(Clone, Debug, Default, PartialEq, serde::Deserialize)]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub struct TabBar {
    #[serde(default)]
    pub items: Vec<Tab>,
    #[serde(default)]
    pub selected: Option<String>,
    #[serde(default)]
    pub hidden: bool,
    /// Optional actions are never selected as tabs. A hidden dock leaves navigation available.
    pub inset: Option<f64>,
    pub action: Option<Tab>,
    pub leading: Option<Tab>,
    pub trailing: Option<Tab>,
}

/// A desktop, and an iPhone before iOS 26, has no Liquid Glass tab bar: nothing is drawn, and it answers false so
/// the app draws its own.
#[cfg(not(target_os = "ios"))]
pub fn tab_bar(_bar: Option<TabBar>) -> Result<bool, String> {
    Ok(false)
}

/// Whether the system's tab bar can show here: never on a desktop.
#[cfg(not(target_os = "ios"))]
pub fn tab_bar_shows() -> bool {
    false
}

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

    // ---- The system's tab bar ------------------------------------------------------------------------------------

    thread_local! {
        /// The bar laid over the window, its target, and what it shows now (so an unchanged ask does nothing).
        static BAR: RefCell<Option<(Controls, Retained<Picker>, super::TabBar)>> = const { RefCell::new(None) };
    }

    struct Tabs {
        ids: RefCell<Vec<String>>,
    }

    define_class!(
        /// UITabBarDelegate: a tab pressed posts `tab-bar` `{ id }` on the bus.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "SpacesTabBarDelegate"]
        #[ivars = Tabs]
        struct Picker;

        unsafe impl NSObjectProtocol for Picker {}

        impl Picker {
            #[unsafe(method(pressed:))]
            fn pressed(&self, sender: &AnyObject) {
                self.dispatch(sender);
            }

            #[unsafe(method(tabBar:didSelectItem:))]
            fn chose(&self, _bar: &AnyObject, item: &AnyObject) {
                self.dispatch(item);
            }
        }
    );

    impl Picker {
        fn dispatch(&self, item: &AnyObject) {
            let tag: isize = unsafe { msg_send![item, tag] };
            if let Some(id) = self.ivars().ids.borrow().get(tag as usize) {
                if crate::kernel::multiple_hosts() {
                    crate::sides::ask(crate::sides::Ask::PhoneChats(id == "chats"));
                    if id == "chats" { return; }
                }
                crate::bus::post("tab-bar".into(), serde_json::json!({ "id": id }));
            }
        }
    }

    /// iOS 26 or later, where a UITabBar is Liquid Glass. Earlier it is the old opaque bar, which the app's own draws better.
    fn glass() -> bool {
        let Ok(process) = class(c"NSProcessInfo") else { return false };
        unsafe {
            let info: Retained<AnyObject> = msg_send![process, processInfo];
            let version: [isize; 3] = {
                #[repr(C)]
                #[derive(Clone, Copy)]
                struct Version {
                    major: isize,
                    minor: isize,
                    patch: isize,
                }
                unsafe impl Encode for Version {
                    const ENCODING: Encoding = Encoding::Struct("NSOperatingSystemVersion", &[isize::ENCODING, isize::ENCODING, isize::ENCODING]);
                }
                let got: Version = msg_send![&*info, operatingSystemVersion];
                [got.major, got.minor, got.patch]
            };
            version[0] >= 26
        }
    }

    /// Draws an SVG of the window's assets as a picture for a tab: 25 points square at the screen's scale, black on
    /// clear, marked as a template so the bar tints it as it tints a symbol (the chosen tab in the accent).
    fn icon(path: &str) -> Option<Retained<AnyObject>> {
        use gpui_kit::AssetSource;
        const POINTS: f32 = 25.;
        let bytes = crate::kernel::assets().load(path).ok()??;
        // Lucide draws with `currentColor`; a template needs only the shape, so any ink will do.
        let text = String::from_utf8_lossy(&bytes).replace("currentColor", "#000");
        let tree = resvg::usvg::Tree::from_str(&text, &resvg::usvg::Options::default()).ok()?;
        let scale: f64 = unsafe {
            let screen: Retained<AnyObject> = msg_send![class(c"UIScreen").ok()?, mainScreen];
            msg_send![&*screen, scale]
        };
        let side = (POINTS * scale as f32).round() as u32;
        let mut pixmap = resvg::tiny_skia::Pixmap::new(side, side)?;
        let size = tree.size();
        let fit = side as f32 / size.width().max(size.height());
        resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(fit, fit), &mut pixmap.as_mut());
        let png = pixmap.encode_png().ok()?;
        unsafe {
            let data: Retained<AnyObject> = msg_send![class(c"NSData").ok()?, dataWithBytes: png.as_ptr().cast::<std::ffi::c_void>(), length: png.len()];
            let image: Option<Retained<AnyObject>> = msg_send![class(c"UIImage").ok()?, imageWithData: &*data, scale: scale];
            // UIImageRenderingModeAlwaysTemplate.
            image.and_then(|image| msg_send![&*image, imageWithRenderingMode: 2isize])
        }
    }

    /// Whether the system's tab bar shows on this iPhone (iOS 26 or later).
    type Object = Retained<AnyObject>;

    struct Controls {
        tabs: Object,
        action: Option<Object>,
        navigation: Option<Object>,
    }

    impl Drop for Controls {
        fn drop(&mut self) {
            for view in [Some(&self.tabs), self.action.as_ref(), self.navigation.as_ref()].into_iter().flatten() {
                let _: () = unsafe { msg_send![&**view, removeFromSuperview] };
            }
        }
    }

    fn image(tab: &super::Tab) -> Result<Option<Object>, String> {
        if let Some(drawn) = tab.icon.as_deref().and_then(icon) {
            return Ok(Some(drawn));
        }
        Ok(unsafe { msg_send![class(c"UIImage")?, systemImageNamed: &*NSString::from_str(tab.symbol.as_deref().unwrap_or("circle"))] })
    }

    fn pin(anchor: Object, to: Object, offset: f64) {
        unsafe {
            let constraint: Object = msg_send![&*anchor, constraintEqualToAnchor: &*to, constant: offset];
            let _: () = msg_send![&*constraint, setActive: true];
        }
    }

    fn mount(window: &AnyObject, view: &AnyObject) {
        unsafe {
            let _: () = msg_send![view, setTranslatesAutoresizingMaskIntoConstraints: false];
            let _: () = msg_send![window, addSubview: view];
        }
    }

    impl Controls {
        fn new(window: &AnyObject, picker: &Picker, bar: &super::TabBar) -> Result<Self, String> {
            unsafe {
                let inset = bar.inset.unwrap_or(20.).clamp(0., 64.);
                let tabs: Object = msg_send![class(c"UITabBar")?, new];
                let _: () = msg_send![&*tabs, setDelegate: picker];
                mount(window, &tabs);
                let safe: Object = msg_send![window, safeAreaLayoutGuide];
                pin(msg_send![&*tabs, leadingAnchor], msg_send![window, leadingAnchor], 0.);
                pin(msg_send![&*tabs, bottomAnchor], msg_send![window, bottomAnchor], 0.);
                pin(msg_send![&*tabs, trailingAnchor], msg_send![window, trailingAnchor], if bar.action.is_some() { -70. } else { 0. });
                let mut views = Self { tabs, action: None, navigation: None };
                let mut ids = bar.items.iter().map(|tab| tab.id.clone()).collect::<Vec<_>>();
                let mut register = |item: &AnyObject, tab: &super::Tab| {
                    let _: () = msg_send![item, setTag: ids.len() as isize];
                    let _: () = msg_send![item, setAccessibilityLabel: &*NSString::from_str(&tab.label)];
                    ids.push(tab.id.clone());
                };
                if let Some(tab) = &bar.action {
                    let config: Object = msg_send![class(c"UIButtonConfiguration")?, glassButtonConfiguration];
                    let _: () = msg_send![&*config, setImage: image(tab)?.as_deref()];
                    let _: () = msg_send![&*config, setCornerStyle: 4isize]; // UIButtonConfigurationCornerStyleCapsule
                    let button: Object = msg_send![class(c"UIButton")?, buttonWithConfiguration: &*config, primaryAction: Option::<&AnyObject>::None];
                    register(&button, tab);
                    let _: () = msg_send![&*button, addTarget: picker, action: objc2::sel!(pressed:), forControlEvents: 1usize << 6];
                    mount(window, &button);
                    for anchor in [msg_send![&*button, widthAnchor], msg_send![&*button, heightAnchor]] as [Object; 2] {
                        let constraint: Object = msg_send![&*anchor, constraintEqualToConstant: 60f64];
                        let _: () = msg_send![&*constraint, setActive: true];
                    }
                    pin(msg_send![&*button, trailingAnchor], msg_send![&*safe, trailingAnchor], -inset);
                    pin(msg_send![&*button, centerYAnchor], msg_send![&*safe, bottomAnchor], -18.);
                    views.action = Some(button);
                }
                if bar.leading.is_some() || bar.trailing.is_some() {
                    let nav: Object = msg_send![class(c"UINavigationBar")?, new];
                    let appearance: Object = msg_send![class(c"UINavigationBarAppearance")?, new];
                    let _: () = msg_send![&*appearance, configureWithTransparentBackground];
                    let _: () = msg_send![&*nav, setStandardAppearance: &*appearance];
                    let item: Object = msg_send![class(c"UINavigationItem")?, new];
                    for (left, tab) in [(true, &bar.leading), (false, &bar.trailing)] {
                        let Some(tab) = tab else { continue };
                        let button: Object = msg_send![msg_send![class(c"UIBarButtonItem")?, alloc], initWithImage: image(tab)?.as_deref(), style: 0isize, target: picker, action: objc2::sel!(pressed:)];
                        register(&button, tab);
                        if left {
                            let _: () = msg_send![&*item, setLeftBarButtonItem: &*button];
                        } else {
                            let _: () = msg_send![&*item, setRightBarButtonItem: &*button];
                        }
                    }
                    let _: () = msg_send![&*nav, setItems: &*NSArray::from_retained_slice(&[item])];
                    mount(window, &nav);
                    pin(msg_send![&*nav, topAnchor], msg_send![&*safe, topAnchor], 4.);
                    pin(msg_send![&*nav, leadingAnchor], msg_send![&*safe, leadingAnchor], inset);
                    pin(msg_send![&*nav, trailingAnchor], msg_send![&*safe, trailingAnchor], -inset);
                    views.navigation = Some(nav);
                }
                *picker.ivars().ids.borrow_mut() = ids;
                Ok(views)
            }
        }
    }

    pub fn tab_bar_shows() -> bool {
        glass()
    }

    /// Lays iOS's own tab bar over the bottom of the window, or takes it away (`None`, or `hidden`). True when the
    /// system's bar is what shows; false when there is none to show (before iOS 26), so the app draws its own.
    pub fn tab_bar(bar: Option<super::TabBar>) -> Result<bool, String> {
        let mtm = MainThreadMarker::new().ok_or("the tab bar is set from the main thread")?;
        if !glass() {
            return Ok(false);
        }
        let Some(bar) = bar.filter(|bar| !bar.items.is_empty()) else {
            BAR.with(|slot| drop(slot.borrow_mut().take()));
            return Ok(true);
        };
        let window = top(mtm).and_then(|top| top.view()).and_then(|view| view.window()).ok_or("there is no window to lay the bar on")?;
        BAR.with(|slot| -> Result<(), String> {
            let mut slot = slot.borrow_mut();
            if slot.as_ref().is_some_and(|(_, _, shown)| *shown == bar) {
                return Ok(());
            }
            let (views, picker) = match slot.take() {
                Some((views, picker, old)) if old.inset == bar.inset && old.action == bar.action && old.leading == bar.leading && old.trailing == bar.trailing
                    && old.items.iter().map(|t| &t.id).eq(bar.items.iter().map(|t| &t.id)) => (views, picker),
                _ => unsafe {
                    let picker = Picker::alloc(mtm).set_ivars(Tabs { ids: RefCell::new(Vec::new()) });
                    let picker: Retained<Picker> = msg_send![super(picker), init];
                    (Controls::new(&window, &picker, &bar)?, picker)
                },
            };
            let view = &*views.tabs;
            unsafe {
                let mut items = Vec::new();
                for (at, tab) in bar.items.iter().enumerate() {
                    let image = image(tab)?;
                    let item: Retained<AnyObject> = msg_send![msg_send![class(c"UITabBarItem")?, alloc], initWithTitle: &*NSString::from_str(&tab.label), image: image.as_deref(), tag: at as isize];
                    if let Some(badge) = &tab.badge {
                        let _: () = msg_send![&*item, setBadgeValue: &*NSString::from_str(badge)];
                    }
                    items.push(item);
                }
                let list = NSArray::from_retained_slice(&items);
                let _: () = msg_send![&*view, setItems: &*list, animated: false];
                let chosen = bar.selected.as_ref().and_then(|id| bar.items.iter().position(|tab| &tab.id == id));
                let item: Option<&AnyObject> = chosen.and_then(|at| items.get(at)).map(|item| &**item);
                let _: () = msg_send![&*view, setSelectedItem: item];
                let _: () = msg_send![&*view, setHidden: bar.hidden];
                let _: () = msg_send![&*window, bringSubviewToFront: &*view];
            }
            if let Some(button) = &views.action {
                let _: () = unsafe { msg_send![&**button, setHidden: bar.hidden] };
            }
            *slot = Some((views, picker, bar));
            Ok(())
        })?;
        Ok(true)
    }
}
