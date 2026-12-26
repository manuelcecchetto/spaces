//! A phone's own pictures and files, handed to the agent: the photo library, the camera or Files, in the system's
//! own pickers.
//!
//! The Mac chooses files in its own dialog, which the brain asks for (`files.rs`); a phone has no folder the Mac can
//! read, so it asks the person here and sends what they chose itself, as bytes, for the brain to keep
//! (`files.receive`). `host.photos(source)` in `theme.rs` calls `pick`:
//!
//! - `"library"`: the system's photo picker (PHPicker), several pictures and videos at once, with no permission to ask:
//!   it runs out of the app's process and hands over only what was chosen;
//! - `"camera"`: the camera (UIImagePickerController, the one picker iOS has for it), one picture or a short video;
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

/// The most one file may weigh (`LIMIT` in `brain/src/files.ts`), and all of one pick: they go to the computer in one
/// message, a third larger in base64, which may hold 256 MB (`MAX_FRAME` in `brain/src/remote.ts`).
const LARGEST: u64 = 100 * 1024 * 1024;
const TOGETHER: u64 = 150 * 1024 * 1024;

/// What one pick may still take. Asked before a file is read, so twenty videos are never in memory together.
#[derive(Default)]
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
struct Room {
    taken: std::sync::atomic::AtomicU64,
    refused: std::sync::atomic::AtomicUsize,
}

#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
impl Room {
    fn take(&self, size: u64) -> bool {
        use std::sync::atomic::Ordering::Relaxed;
        let fits = size <= LARGEST && self.taken.fetch_add(size, Relaxed) + size <= TOGETHER;
        if !fits {
            if size <= LARGEST { self.taken.fetch_sub(size, Relaxed); }
            self.refused.fetch_add(1, Relaxed);
        }
        fits
    }

    fn read(&self, path: &std::path::Path) -> Option<Vec<u8>> {
        self.take(path.metadata().ok()?.len()).then(|| std::fs::read(path).ok()).flatten()
    }

    /// Said, not skipped in silence: to the person a file that did not attach is a "+" that did nothing.
    fn left_out(&self, chosen: usize, kept: usize) -> Option<String> {
        let refused = self.refused.load(std::sync::atomic::Ordering::Relaxed);
        let unread = chosen.saturating_sub(kept + refused);
        let files = |n: usize| if n == 1 { "1 file was".to_owned() } else { format!("{n} files were") };
        let mut said = Vec::new();
        if refused > 0 { said.push(format!("{} too large: up to 100 MB each and 150 MB together.", files(refused))); }
        if unread > 0 { said.push(format!("{} not readable. Try again.", files(unread))); }
        (!said.is_empty()).then(|| said.join(" "))
    }
}

/// "Photo 2026-11-18 06.20.31.jpg", with " 2", " 3" … for the rest of the same pick: a name the person can tell one
/// picture from another by.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
fn name(what: &str, at: usize, extension: &str) -> String {
    let now = unsafe { libc::time(std::ptr::null_mut()) };
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    #[cfg(not(windows))]
    unsafe { libc::localtime_r(&now, &mut tm) };
    #[cfg(windows)]
    unsafe { libc::localtime_s(&mut tm, &now) };
    let count = if at == 0 { String::new() } else { format!(" {}", at + 1) };
    format!(
        "{what} {:04}-{:02}-{:02} {:02}.{:02}.{:02}{count}.{extension}",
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
    use std::path::PathBuf;
    use std::rc::Rc;
    use std::sync::Arc;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObject, ProtocolObject};
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send};
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSError, NSItemProvider, NSObjectProtocol, NSString, NSURL};
    use objc2_ui_kit::{
        UIApplication, UIDocumentPickerDelegate, UIDocumentPickerViewController, UIImage, UIImagePickerController,
        UIImagePickerControllerDelegate, UIImagePickerControllerInfoKey, UIImagePickerControllerMediaURL, UIImagePickerControllerOriginalImage,
        UIImagePickerControllerQualityType, UIImagePickerControllerSourceType, UINavigationControllerDelegate, UIViewController, UIWindowScene,
    };
    use objc2_uniform_type_identifiers::{UTType, UTTypeItem};

    use super::{MOST, Picked, Room, name};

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
                if let Some(film) = unsafe { info.objectForKey(UIImagePickerControllerMediaURL) }.and_then(|url| url.downcast::<NSURL>().ok()) {
                    let room = Room::default();
                    let picked: Picked = film.path().map(|path| PathBuf::from(path.to_string())).and_then(|path| {
                        let bytes = room.read(&path);
                        drop(std::fs::remove_file(&path));
                        Some((name("Video", 0, &extension(&path)), bytes?))
                    }).into_iter().collect();
                    say(&room, 1, picked.len());
                    return self.finish(picker, picked);
                }
                let image = unsafe { info.objectForKey(UIImagePickerControllerOriginalImage) };
                let jpeg = image
                    .and_then(|image| image.downcast::<UIImage>().ok())
                    .and_then(|image| image.jpeg_representation(QUALITY))
                    .map(|data| data.to_vec());
                let picked = jpeg.map(|bytes| vec![(name("Photo", 0, "jpg"), bytes)]).unwrap_or_default();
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
                let room = Room::default();
                let picked: Picked = urls
                    .iter()
                    .take(MOST as usize)
                    .filter_map(|url| {
                        let path = PathBuf::from(url.path()?.to_string());
                        let bytes = room.read(&path);
                        let name = url.lastPathComponent().map(|name| name.to_string()).unwrap_or_else(|| "File".into());
                        drop(std::fs::remove_file(&path));
                        Some((name, bytes?))
                    })
                    .collect();
                say(&room, urls.count().min(MOST as usize), picked.len());
                self.finish(picker, picked);
            }

            #[unsafe(method(documentPickerWasCancelled:))]
            fn documents_cancelled(&self, picker: &UIDocumentPickerViewController) {
                self.finish(picker, Vec::new());
            }
        }

        impl Delegate {
            /// Any picker swiped away, which its own delegate is not told of: without it the script waited for ever.
            #[unsafe(method(presentationControllerDidDismiss:))]
            fn swiped_away(&self, _presentation: &AnyObject) {
                drop(self.ivars().reply.try_send(Vec::new()));
                OPEN.with(|open| open.borrow_mut().take());
            }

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

    fn extension(path: &std::path::Path) -> String {
        path.extension().map_or_else(|| "mov".into(), |extension| extension.to_string_lossy().to_lowercase())
    }

    fn say(room: &Room, chosen: usize, kept: usize) {
        if let Some(text) = room.left_out(chosen, kept) {
            tracing::warn!("picked files: {text}");
            crate::bus::post("action-error".into(), serde_json::json!({ "text": text }));
        }
    }

    /// Loads each picked picture or video off the main thread, in the order chosen, and sends them together once all
    /// are in: videos, PNG, JPEG and GIF as they are, any other picture (HEIC, the camera's own) as JPEG.
    fn load(providers: Vec<Retained<NSItemProvider>>, reply: async_channel::Sender<Picked>) {
        if providers.is_empty() {
            drop(reply.try_send(Vec::new()));
            return;
        }
        let count = providers.len();
        // One kept in iCloud is fetched first: the field shows how many are coming meanwhile.
        crate::bus::post("photos-chosen".into(), serde_json::json!({ "count": count }));
        let room = Arc::new(Room::default());
        let slots: Rc<RefCell<Vec<Option<Option<(String, Vec<u8>)>>>>> = Rc::new(RefCell::new(vec![None; count]));
        for (at, provider) in providers.into_iter().enumerate() {
            let has = |kind: &str| provider.hasItemConformingToTypeIdentifier(&NSString::from_str(kind));
            let (slots, reply) = (slots.clone(), reply.clone());
            // Each comes in on a thread of the system's; the slots live on the main one, where UIImage is used too.
            let film = !has("public.image") && has("public.movie");
            let kept = KEPT.into_iter().find(|(kind, _)| has(kind));
            let (ended, all) = (room.clone(), room.clone());
            let done = move |read: Option<(String, Vec<u8>)>| {
                let (slots, reply, room) = (slots.clone(), reply.clone(), ended.clone());
                let read = std::cell::Cell::new(read);
                let block = block2::RcBlock::new(move || {
                    let one = read.take().and_then(|(extension, bytes)| {
                        if film { return Some((name("Video", at, &extension), bytes)); }
                        let bytes = if kept.is_some() { bytes } else { jpeg(&bytes)? };
                        room.take(bytes.len() as u64).then(|| (name("Photo", at, &extension), bytes))
                    });
                    let mut slots = slots.borrow_mut();
                    slots[at] = Some(one);
                    if slots.iter().all(Option::is_some) {
                        let picked: Picked = slots.drain(..).flatten().flatten().collect();
                        say(&room, count, picked.len());
                        drop(reply.try_send(picked));
                    }
                });
                unsafe { objc2_foundation::NSOperationQueue::mainQueue().addOperationWithBlock(&block) };
            };
            if film {
                // As a file, which is there only until the block ends: its size is known before it is read.
                let block = block2::RcBlock::new(move |url: *mut NSURL, _error: *mut NSError| {
                    let path = unsafe { url.as_ref() }.and_then(|url| url.path()).map(|path| PathBuf::from(path.to_string()));
                    done(path.and_then(|path| Some((extension(&path), all.read(&path)?))));
                });
                let _progress = unsafe { provider.loadFileRepresentationForTypeIdentifier_completionHandler(&NSString::from_str("public.movie"), &block) };
                continue;
            }
            let (kind, extension) = kept.unwrap_or(("public.image", "jpg"));
            let block = block2::RcBlock::new(move |data: *mut NSData, _error: *mut NSError| {
                done(unsafe { data.as_ref() }.map(|data| (extension.to_owned(), data.to_vec())));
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

    /// The photo library's picker: several pictures and videos, chosen in the order they are tapped.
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
            let videos: Retained<AnyObject> = msg_send![filter_class, videosFilter];
            let either: Retained<AnyObject> = msg_send![filter_class, anyFilterMatchingSubfilters: &*NSArray::from_retained_slice(&[images, videos])];
            let _: () = msg_send![&*configuration, setFilter: &*either];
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
                // A recording is nowhere but here, so it is stopped before it is too large to send (1080p, 17 Mbit/s).
                picker.setMediaTypes(&NSArray::from_retained_slice(&[NSString::from_str("public.image"), NSString::from_str("public.movie")]));
                picker.setVideoQuality(UIImagePickerControllerQualityType::TypeHigh);
                picker.setVideoMaximumDuration(45.);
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
        // Before it is shown, or the first swipe is missed.
        unsafe {
            let presentation: Option<Retained<AnyObject>> = msg_send![&*picker, presentationController];
            if let Some(presentation) = presentation {
                OPEN.with(|open| {
                    if let Some((_, delegate)) = open.borrow().as_ref() {
                        let _: () = msg_send![&*presentation, setDelegate: &**delegate];
                    }
                });
            }
        }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pick_takes_only_what_one_message_can_carry_and_says_the_rest() {
        let room = Room::default();
        assert!(room.take(LARGEST) && !room.take(LARGEST + 1) && !room.take(LARGEST));
        assert!(room.take(TOGETHER - LARGEST) && !room.take(1));
        assert_eq!(room.left_out(5, 2).unwrap(), "3 files were too large: up to 100 MB each and 150 MB together.");
        assert_eq!(room.left_out(6, 2).unwrap(), "3 files were too large: up to 100 MB each and 150 MB together. 1 file was not readable. Try again.");
        assert_eq!(Room::default().left_out(2, 2), None);
        assert!(TOGETHER / 3 * 4 < 256 * 1024 * 1024, "in base64 it fits a frame");
    }
}
