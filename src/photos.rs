//! A phone's own pictures and files, handed to the agent: the photo library, the camera or Files, in the system's
//! own pickers.
//!
//! The Mac chooses files in its own dialog, which the brain asks for (`files.rs`); a phone has no folder the Mac can
//! read, so it asks the person here and sends what they chose itself, as bytes, for the brain to keep
//! (`files.receive`). `host.photos(source)` in `theme.rs` calls `pick`:
//!
//! - `"library"`: the system's photo picker (PHPicker), several pictures at once, with no permission to ask: it runs
//!   out of the app's process and hands over only what was chosen;
//! - `"camera"`: the camera (UIImagePickerController, the one picker iOS has for it), one picture;
//! - `"files"`: the Files picker (UIDocumentPickerViewController), several files of any kind, as copies.

/// What the person picked: each file's name and its bytes. Empty when they closed the picker.
pub type Picked = Vec<(String, Vec<u8>)>;

#[cfg(target_os = "ios")]
pub use ios::pick;

/// A Mac has no such picker: its scripts use `files.pick`.
#[cfg(not(target_os = "ios"))]
pub fn pick(_source: &str) -> Result<async_channel::Receiver<Picked>, String> {
    Err("host.photos is for a phone; a Mac uses files.pick".into())
}

/// A Mac draws its own "+" menu: there is no system one to show.
#[cfg(not(target_os = "ios"))]
pub fn menu(_at: [f64; 4], _items: Vec<(String, String, String)>) -> Result<async_channel::Receiver<Option<String>>, String> {
    Err("host.menu is for a phone".into())
}

#[cfg(target_os = "ios")]
pub use ios::menu;

/// The most a pick takes at once: what one message to the Mac can carry well.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
const MOST: isize = 20;

/// "Photo 2026-11-18 06.20.31.jpg", with " 2", " 3" … for the rest of the same pick: a name the person can tell one
/// picture from another by.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn name(at: usize, extension: &str) -> String {
    let now = unsafe { libc::time(std::ptr::null_mut()) };
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    #[cfg(not(windows))]
    unsafe { libc::localtime_r(&now, &mut tm) };
    #[cfg(windows)]
    unsafe { libc::localtime_s(&mut tm, &now) };
    let count = if at == 0 { String::new() } else { format!(" {}", at + 1) };
    format!(
        "Photo {:04}-{:02}-{:02} {:02}.{:02}.{:02}{count}.{extension}",
        tm.tm_year + 1900,
        tm.tm_mon + 1,
        tm.tm_mday,
        tm.tm_hour,
        tm.tm_min,
        tm.tm_sec
    )
}

#[cfg(target_os = "ios")]
mod ios {
    use std::cell::RefCell;
    use std::rc::Rc;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObject, ProtocolObject};
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSError, NSItemProvider, NSObjectProtocol, NSString, NSURL};
    use objc2_ui_kit::{
        UIApplication, UIDocumentPickerDelegate, UIDocumentPickerViewController, UIImage, UIImagePickerController,
        UIImagePickerControllerDelegate, UIImagePickerControllerInfoKey, UIImagePickerControllerOriginalImage,
        UIImagePickerControllerSourceType, UINavigationControllerDelegate, UIViewController, UIWindowScene,
    };
    use objc2_uniform_type_identifiers::{UTType, UTTypeItem};

    use super::{MOST, Picked, name};

    /// How much a picture is compressed: barely, since the agent may read small print in it.
    const QUALITY: f64 = 0.85;

    /// A picture's kinds the window draws as they are; any other picture is sent as JPEG.
    const KEPT: [(&str, &str); 3] = [("public.png", "png"), ("public.jpeg", "jpg"), ("com.compuserve.gif", "gif")];

    thread_local! {
        /// The open picker and its delegate, which UIKit holds weakly.
        static OPEN: RefCell<Option<(Retained<UIViewController>, Retained<Delegate>)>> = const { RefCell::new(None) };
    }

    struct Ivars {
        reply: async_channel::Sender<Picked>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "SpacesPickerDelegate"]
        #[ivars = Ivars]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}
        unsafe impl UINavigationControllerDelegate for Delegate {}

        unsafe impl UIImagePickerControllerDelegate for Delegate {
            #[unsafe(method(imagePickerController:didFinishPickingMediaWithInfo:))]
            unsafe fn picked(&self, picker: &UIImagePickerController, info: &NSDictionary<UIImagePickerControllerInfoKey, AnyObject>) {
                let image = unsafe { info.objectForKey(UIImagePickerControllerOriginalImage) };
                let jpeg = image
                    .and_then(|image| image.downcast::<UIImage>().ok())
                    .and_then(|image| image.jpeg_representation(QUALITY))
                    .map(|data| data.to_vec());
                let picked = jpeg.map(|bytes| vec![(name(0, "jpg"), bytes)]).unwrap_or_default();
                self.finish(picker, picked);
            }

            #[unsafe(method(imagePickerControllerDidCancel:))]
            fn cancelled(&self, picker: &UIImagePickerController) {
                self.finish(picker, Vec::new());
            }
        }

        unsafe impl UIDocumentPickerDelegate for Delegate {
            #[unsafe(method(documentPicker:didPickDocumentsAtURLs:))]
            fn documents(&self, picker: &UIDocumentPickerViewController, urls: &NSArray<NSURL>) {
                // Opened as copies (`asCopy`), so each is the app's own file, readable at once.
                let picked = urls
                    .iter()
                    .take(MOST as usize)
                    .filter_map(|url| {
                        let path = url.path()?.to_string();
                        let bytes = std::fs::read(&path).ok()?;
                        let name = url.lastPathComponent().map(|name| name.to_string()).unwrap_or_else(|| "File".into());
                        drop(std::fs::remove_file(&path));
                        Some((name, bytes))
                    })
                    .collect();
                self.finish(picker, picked);
            }

            #[unsafe(method(documentPickerWasCancelled:))]
            fn documents_cancelled(&self, picker: &UIDocumentPickerViewController) {
                self.finish(picker, Vec::new());
            }
        }

        impl Delegate {
            /// PHPickerViewControllerDelegate. PhotosUI's crate binds the picker for macOS only, so its delegate method
            /// is declared here by name; the results are `PHPickerResult`s, each with an `itemProvider`.
            #[unsafe(method(picker:didFinishPicking:))]
            fn library(&self, picker: &UIViewController, results: &NSArray<AnyObject>) {
                let providers: Vec<Retained<NSItemProvider>> =
                    results.iter().map(|result| unsafe { msg_send![&*result, itemProvider] }).collect();
                let reply = self.ivars().reply.clone();
                picker.dismissViewControllerAnimated_completion(true, None);
                OPEN.with(|open| open.borrow_mut().take());
                load(providers, reply);
            }
        }
    );

    impl Delegate {
        fn new(reply: async_channel::Sender<Picked>, mtm: MainThreadMarker) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(Ivars { reply });
            unsafe { msg_send![super(this), init] }
        }

        fn finish(&self, picker: &UIViewController, picked: Picked) {
            drop(self.ivars().reply.try_send(picked));
            picker.dismissViewControllerAnimated_completion(true, None);
            OPEN.with(|open| open.borrow_mut().take());
        }
    }

    /// Loads each picked picture off the main thread, in the order chosen, and sends them together once all are in:
    /// PNG, JPEG and GIF as they are, anything else (HEIC, the camera's own) as JPEG.
    fn load(providers: Vec<Retained<NSItemProvider>>, reply: async_channel::Sender<Picked>) {
        if providers.is_empty() {
            drop(reply.try_send(Vec::new()));
            return;
        }
        let count = providers.len();
        let slots: Rc<RefCell<Vec<Option<Option<(String, Vec<u8>)>>>>> = Rc::new(RefCell::new(vec![None; count]));
        for (at, provider) in providers.into_iter().enumerate() {
            let kept = KEPT.into_iter().find(|(kind, _)| provider.hasItemConformingToTypeIdentifier(&NSString::from_str(kind)));
            let (kind, extension, convert) = match kept {
                Some((kind, extension)) => (kind, extension, false),
                None => ("public.image", "jpg", true),
            };
            let slots = slots.clone();
            let reply = reply.clone();
            let block = block2::RcBlock::new(move |data: *mut NSData, _error: *mut NSError| {
                let bytes = unsafe { data.as_ref() }.map(|data| data.to_vec());
                // Back on the main thread, where UIImage and the slots live.
                let slots = slots.clone();
                let reply = reply.clone();
                let done = block2::RcBlock::new(move || {
                    let bytes = bytes.clone().and_then(|bytes| if convert { jpeg(&bytes) } else { Some(bytes) });
                    let mut slots = slots.borrow_mut();
                    slots[at] = Some(bytes.map(|bytes| (name(at, extension), bytes)));
                    if slots.iter().all(Option::is_some) {
                        let picked: Picked = slots.drain(..).flatten().flatten().collect();
                        if picked.len() < count {
                            tracing::warn!("{} of {count} picked pictures could not be read", count - picked.len());
                        }
                        drop(reply.try_send(picked));
                    }
                });
                unsafe { objc2_foundation::NSOperationQueue::mainQueue().addOperationWithBlock(&done) };
            });
            let _progress =
                unsafe { provider.loadDataRepresentationForTypeIdentifier_completionHandler(&NSString::from_str(kind), &block) };
        }
    }

    /// A picture of any kind iOS reads (HEIC above all), as JPEG.
    fn jpeg(bytes: &[u8]) -> Option<Vec<u8>> {
        let data = NSData::with_bytes(bytes);
        UIImage::imageWithData(&data)?.jpeg_representation(QUALITY).map(|data| data.to_vec())
    }

    /// The view controller on top, which the picker is presented from: the app's window is its scene's, and the
    /// application's own `keyWindow` is nil in an app with scenes.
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

    /// The photo library's picker: several pictures, nothing else, chosen in the order they are tapped.
    fn library(delegate: &Delegate) -> Result<Retained<UIViewController>, String> {
        let configuration_class = AnyClass::get(c"PHPickerConfiguration").ok_or("PhotosUI is not available")?;
        let picker_class = AnyClass::get(c"PHPickerViewController").ok_or("PhotosUI is not available")?;
        let filter_class = AnyClass::get(c"PHPickerFilter").ok_or("PhotosUI is not available")?;
        unsafe {
            let configuration: Retained<AnyObject> = msg_send![configuration_class, new];
            let _: () = msg_send![&*configuration, setSelectionLimit: MOST];
            // Ordered: the pictures arrive in the order the person tapped them, numbered on the thumbnails.
            let _: () = msg_send![&*configuration, setSelection: 1isize];
            let images: Retained<AnyObject> = msg_send![filter_class, imagesFilter];
            let _: () = msg_send![&*configuration, setFilter: &*images];
            // Current: a picture as it is kept, no conversion in the picker; `load` converts what the window cannot draw.
            let _: () = msg_send![&*configuration, setPreferredAssetRepresentationMode: 1isize];
            let picker: Retained<UIViewController> = msg_send![msg_send![picker_class, alloc], initWithConfiguration: &*configuration];
            let _: () = msg_send![&*picker, setDelegate: delegate];
            Ok(picker)
        }
    }

    /// Opens the picker over the app: `"camera"` takes a picture, `"files"` chooses files in Files, anything else
    /// chooses pictures from the library. The receiver gets what was picked once the person is done.
    pub fn pick(source: &str) -> Result<async_channel::Receiver<Picked>, String> {
        let mtm = MainThreadMarker::new().ok_or("the picker opens from the main thread")?;
        // A picker closed in a way that tells no delegate (swiped away, or one that never came up) would otherwise
        // count as open for ever, and every later pick was refused with "already open" (2026-11-22, the owner's
        // camera). One that is not on screen any more is let go, its pick ending empty.
        let stale = OPEN.with(|open| {
            open.borrow().as_ref().is_some_and(|(picker, _)| picker.presentingViewController().is_none() && !picker.isBeingPresented())
        });
        if stale {
            if let Some((_, delegate)) = OPEN.with(|open| open.borrow_mut().take()) {
                drop(delegate.ivars().reply.try_send(Vec::new()));
            }
        }
        if OPEN.with(|open| open.borrow().is_some()) {
            return Err("The picker is already open.".into());
        }
        let top = top(mtm).ok_or("there is no window to show the picker over")?;
        let (reply, picked) = async_channel::bounded(1);
        let delegate = Delegate::new(reply, mtm);
        let picker: Retained<UIViewController> = match source {
            "camera" => {
                let kind = UIImagePickerControllerSourceType::Camera;
                if !UIImagePickerController::isSourceTypeAvailable(kind, mtm) {
                    return Err("This iPhone has no camera to take a picture with.".into());
                }
                let picker = UIImagePickerController::new(mtm);
                picker.setSourceType(kind);
                let object: &AnyObject = delegate.as_ref();
                unsafe { picker.setDelegate(Some(object)) };
                Retained::into_super(Retained::into_super(picker))
            }
            "files" => {
                let kinds = NSArray::from_slice(&[unsafe { UTTypeItem } as &UTType]);
                let picker = UIDocumentPickerViewController::initForOpeningContentTypes_asCopy(
                    UIDocumentPickerViewController::alloc(mtm),
                    &kinds,
                    true,
                );
                picker.setAllowsMultipleSelection(true);
                picker.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
                Retained::into_super(picker)
            }
            _ => library(&delegate)?,
        };
        OPEN.with(|open| open.borrow_mut().replace((picker.clone(), delegate)));
        top.presentViewController_animated_completion(&picker, true, None);
        Ok(picked)
    }

    thread_local! {
        /// The button the system's menu hangs from, laid over the drawn "+" while its menu is open, and what the
        /// menu answers to: the id of the item chosen, or nothing when it went away.
        static MENU: RefCell<Option<(Retained<objc2_ui_kit::UIButton>, async_channel::Sender<Option<String>>)>> = const { RefCell::new(None) };
    }

    define_class!(
        /// A clear button the system's menu hangs from. It is told when its menu goes away, which a plain button
        /// keeps to itself.
        #[unsafe(super(objc2_ui_kit::UIButton, objc2_ui_kit::UIControl, objc2_ui_kit::UIView, objc2_ui_kit::UIResponder, NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "SpacesMenuButton"]
        struct MenuButton;

        impl MenuButton {
            /// The menu went away, with an item chosen or not. A chosen item's handler runs once the menu has
            /// gone, so the answer "nothing" waits for the end of the animation, and is dropped when a choice came.
            #[unsafe(method(contextMenuInteraction:willEndForConfiguration:animator:))]
            fn ended(&self, interaction: &AnyObject, configuration: &AnyObject, animator: Option<&AnyObject>) {
                unsafe {
                    let _: () = msg_send![super(self), contextMenuInteraction: interaction, willEndForConfiguration: configuration, animator: animator];
                }
                let done = block2::RcBlock::new(|| close(None));
                match animator {
                    Some(animator) => unsafe {
                        let _: () = msg_send![animator, addCompletion: &*done];
                    },
                    None => unsafe { objc2_foundation::NSOperationQueue::mainQueue().addOperationWithBlock(&done) },
                }
            }
        }
    );

    /// Takes the button away and answers the script, once.
    fn close(chosen: Option<String>) {
        if let Some((button, reply)) = MENU.with(|menu| menu.borrow_mut().take()) {
            drop(reply.try_send(chosen));
            button.removeFromSuperview();
        }
    }

    /// Shows the system's own menu (a `UIMenu`, as the Claude and ChatGPT apps' "+" does) from a clear button laid over
    /// `at` (x, y, width, height in the window's points), with `items` as (id, title, SF Symbol). Resolves with the id
    /// of the item chosen, or `None`. Opening a button's menu without a touch needs iOS 17.4 (`performPrimaryAction`);
    /// before that this fails and the script draws its own.
    pub fn menu(at: [f64; 4], items: Vec<(String, String, String)>) -> Result<async_channel::Receiver<Option<String>>, String> {
        use objc2_foundation::{NSOperatingSystemVersion, NSProcessInfo};
        use objc2_ui_kit::{UIAction, UIButton, UIButtonType, UIMenu, UIMenuElement};
        let mtm = MainThreadMarker::new().ok_or("the menu opens from the main thread")?;
        let new_enough = NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(NSOperatingSystemVersion {
            majorVersion: 17,
            minorVersion: 4,
            patchVersion: 0,
        });
        if !new_enough {
            return Err("the system's menu needs iOS 17.4".into());
        }
        close(None);
        let view = top(mtm).and_then(|top| top.view()).ok_or("there is no window to show the menu over")?;
        let (reply, chosen) = async_channel::bounded(1);
        let actions: Vec<Retained<UIMenuElement>> = items
            .into_iter()
            .map(|(id, title, symbol)| {
                let handler = block2::RcBlock::new(move |_: std::ptr::NonNull<UIAction>| close(Some(id.clone())));
                let image = objc2_ui_kit::UIImage::systemImageNamed(&NSString::from_str(&symbol));
                let action = unsafe {
                    UIAction::actionWithTitle_image_identifier_handler(
                        &NSString::from_str(&title),
                        image.as_deref(),
                        None,
                        block2::RcBlock::as_ptr(&handler),
                        mtm,
                    )
                };
                Retained::into_super(action)
            })
            .collect();
        let menu = UIMenu::menuWithChildren(&NSArray::from_retained_slice(&actions), mtm);
        let button: Retained<UIButton> = unsafe { msg_send![<MenuButton as objc2::ClassType>::class(), buttonWithType: UIButtonType::Custom] };
        let [x, y, width, height] = at;
        button.setFrame(objc2_foundation::NSRect::new(
            objc2_foundation::NSPoint::new(x, y),
            objc2_foundation::NSSize::new(width, height),
        ));
        button.setMenu(Some(&menu));
        button.setShowsMenuAsPrimaryAction(true);
        view.addSubview(&button);
        MENU.with(|slot| slot.borrow_mut().replace((button.clone(), reply)));
        unsafe {
            let _: () = msg_send![&*button, performPrimaryAction];
        }
        Ok(chosen)
    }

}
