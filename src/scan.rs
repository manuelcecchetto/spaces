//! A phone's own QR scanner for the Mac's pairing code: the camera full screen with a frame to aim at, closed by
//! Cancel or by the first code that is a Spaces link. Pairing from the welcome screen, without the detour through the
//! Camera app and its "Open in Spaces" banner (which still works: `on_open_urls` in kernel.rs).
//!
//! AVFoundation is reached by class name and `msg_send!`, as PHPicker is in `photos.rs`: no binding crate of it is in
//! the tree. The camera asks its permission the first time (`NSCameraUsageDescription`, ios/Info.plist).

/// Opens the scanner. The receiver gets the link the camera read, or `None` when the person cancelled; an error when
/// there is no camera or no permission, in words for the person.
#[cfg(target_os = "ios")]
pub use ios::scan;

#[cfg(not(target_os = "ios"))]
pub fn scan() -> Result<async_channel::Receiver<Result<Option<String>, String>>, String> {
    Err("Scanning is for a phone.".into())
}

#[cfg(target_os = "ios")]
mod ios {
    use std::cell::RefCell;
    use std::ffi::c_void;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, AnyObject, NSObject, Sel};
    use objc2::{DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
    use objc2_foundation::{NSArray, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString};
    use objc2_ui_kit::{UIApplication, UIButton, UIButtonType, UIColor, UIControlEvents, UIControlState, UIView, UIViewController, UIWindowScene};

    #[link(name = "AVFoundation", kind = "framework")]
    unsafe extern "C" {
        static AVMediaTypeVideo: &'static NSString;
        static AVMetadataObjectTypeQRCode: &'static NSString;
        static AVLayerVideoGravityResizeAspectFill: &'static NSString;
    }

    unsafe extern "C" {
        static _dispatch_main_q: c_void;
    }

    struct Open {
        controller: Retained<UIViewController>,
        session: Retained<AnyObject>,
        delegate: Retained<Delegate>,
    }

    thread_local! {
        /// The scanner on screen, held while it is: UIKit and AVFoundation keep the delegate weakly.
        static OPEN: RefCell<Option<Open>> = const { RefCell::new(None) };
    }

    struct Ivars {
        reply: async_channel::Sender<Result<Option<String>, String>>,
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "SpacesScanDelegate"]
        #[ivars = Ivars]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        impl Delegate {
            /// AVCaptureMetadataOutputObjectsDelegate, on the main queue: the first Spaces link ends the scan; any other
            /// code is passed over, so a menu's QR code on the same table does not.
            #[unsafe(method(captureOutput:didOutputMetadataObjects:fromConnection:))]
            fn found(&self, _output: &AnyObject, objects: &NSArray<AnyObject>, _connection: &AnyObject) {
                for object in objects.iter() {
                    let text: Option<Retained<NSString>> = unsafe { msg_send![&*object, stringValue] };
                    let Some(text) = text.map(|text| text.to_string()) else { continue };
                    finish(Some(text.trim().to_owned()));
                    return;
                }
            }

            #[unsafe(method(cancel))]
            fn cancel(&self) {
                finish(None);
            }
        }
    );

    impl Delegate {
        fn new(reply: async_channel::Sender<Result<Option<String>, String>>, mtm: MainThreadMarker) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(Ivars { reply });
            unsafe { msg_send![super(this), init] }
        }
    }

    /// Stops the camera, closes the scanner and answers, once.
    fn finish(link: Option<String>) {
        let Some(open) = OPEN.with(|open| open.borrow_mut().take()) else { return };
        unsafe {
            let _: () = msg_send![&*open.session, stopRunning];
        }
        drop(open.delegate.ivars().reply.try_send(Ok(link)));
        open.controller.dismissViewControllerAnimated_completion(true, None);
    }

    /// The view controller on top, as in `photos.rs`.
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

    fn class(name: &std::ffi::CStr) -> Result<&'static AnyClass, String> {
        AnyClass::get(name).ok_or_else(|| "This iPhone cannot scan here; use its Camera app instead.".to_owned())
    }

    /// 0 not asked, 1 restricted, 2 denied, 3 allowed.
    fn status() -> Result<isize, String> {
        let device = class(c"AVCaptureDevice")?;
        Ok(unsafe { msg_send![device, authorizationStatusForMediaType: AVMediaTypeVideo] })
    }

    pub fn scan() -> Result<async_channel::Receiver<Result<Option<String>, String>>, String> {
        let mtm = MainThreadMarker::new().ok_or("the scanner opens from the main thread")?;
        if OPEN.with(|open| open.borrow().is_some()) {
            return Err("The scanner is already open.".into());
        }
        let (reply, answer) = async_channel::bounded(1);
        match status()? {
            3 => present(reply, mtm)?,
            0 => {
                // The system asks; its answer comes on a queue of its own, and the scanner opens on the main one.
                let reply = std::sync::Mutex::new(Some(reply));
                let asked = block2::RcBlock::new(move |granted: objc2::runtime::Bool| {
                    let Some(reply) = reply.lock().unwrap().take() else { return };
                    let then = block2::RcBlock::new(move || {
                        let opened = MainThreadMarker::new().ok_or(String::new()).and_then(|mtm| {
                            if granted.as_bool() { present(reply.clone(), mtm) } else { Err("Allow camera access in Settings › Spaces to scan a pairing code.".into()) }
                        });
                        if let Err(error) = opened {
                            drop(reply.try_send(Err(error)));
                        }
                    });
                    unsafe { objc2_foundation::NSOperationQueue::mainQueue().addOperationWithBlock(&then) };
                });
                let device = class(c"AVCaptureDevice")?;
                unsafe {
                    let _: () = msg_send![device, requestAccessForMediaType: AVMediaTypeVideo, completionHandler: &*asked];
                }
            }
            _ => return Err("Spaces may not use the camera. Allow it in Settings › Spaces › Camera.".into()),
        }
        Ok(answer)
    }

    fn present(reply: async_channel::Sender<Result<Option<String>, String>>, mtm: MainThreadMarker) -> Result<(), String> {
        let top = top(mtm).ok_or("there is no window to show the scanner over")?;
        unsafe {
            let device: Option<Retained<AnyObject>> = msg_send![class(c"AVCaptureDevice")?, defaultDeviceWithMediaType: AVMediaTypeVideo];
            let device = device.ok_or("This iPhone has no camera to scan with.")?;
            let mut error: *mut AnyObject = std::ptr::null_mut();
            let input: Option<Retained<AnyObject>> =
                msg_send![class(c"AVCaptureDeviceInput")?, deviceInputWithDevice: &*device, error: &mut error];
            let input = input.ok_or("The camera could not be opened.")?;
            let session: Retained<AnyObject> = msg_send![class(c"AVCaptureSession")?, new];
            let can: bool = msg_send![&*session, canAddInput: &*input];
            if !can {
                return Err("The camera is in use.".into());
            }
            let _: () = msg_send![&*session, addInput: &*input];
            let output: Retained<AnyObject> = msg_send![class(c"AVCaptureMetadataOutput")?, new];
            let can: bool = msg_send![&*session, canAddOutput: &*output];
            if !can {
                return Err("The camera cannot read codes.".into());
            }
            let _: () = msg_send![&*session, addOutput: &*output];
            let delegate = Delegate::new(reply, mtm);
            let main = &_dispatch_main_q as *const c_void;
            let _: () = msg_send![&*output, setMetadataObjectsDelegate: &*delegate, queue: main];
            let kinds = NSArray::from_slice(&[AVMetadataObjectTypeQRCode]);
            let _: () = msg_send![&*output, setMetadataObjectTypes: &*kinds];

            // The screen: the camera filling it, a frame in the middle to aim with, a line under it, and Cancel.
            let controller = UIViewController::new(mtm);
            let _: () = msg_send![&*controller, setModalPresentationStyle: 0isize]; // full screen
            let view = controller.view().ok_or("no view for the scanner")?;
            view.setBackgroundColor(Some(&UIColor::blackColor()));
            let bounds = top.view().map(|view| view.bounds()).unwrap_or(NSRect::new(NSPoint::new(0., 0.), NSSize::new(390., 844.)));
            view.setFrame(bounds);
            let preview: Retained<AnyObject> = msg_send![class(c"AVCaptureVideoPreviewLayer")?, layerWithSession: &*session];
            let _: () = msg_send![&*preview, setVideoGravity: AVLayerVideoGravityResizeAspectFill];
            let _: () = msg_send![&*preview, setFrame: bounds];
            let layer: Retained<AnyObject> = msg_send![&*view, layer];
            let _: () = msg_send![&*layer, addSublayer: &*preview];

            let (width, height) = (bounds.size.width, bounds.size.height);
            let side = (width * 0.68).min(300.);
            let frame = UIView::initWithFrame(
                UIView::alloc(mtm),
                NSRect::new(NSPoint::new((width - side) / 2., (height - side) / 2. - 30.), NSSize::new(side, side)),
            );
            let edge: Retained<AnyObject> = msg_send![&*frame, layer];
            let white = UIColor::whiteColor();
            let cg: *mut c_void = msg_send![&*white, CGColor];
            let _: () = msg_send![&*edge, setBorderColor: cg];
            let _: () = msg_send![&*edge, setBorderWidth: 3.0f64];
            let _: () = msg_send![&*edge, setCornerRadius: 28.0f64];
            view.addSubview(&frame);

            let label: Retained<AnyObject> = msg_send![class(c"UILabel")?, new];
            let _: () = msg_send![&*label, setText: &*NSString::from_str("Point at the code in Spaces on your Mac")];
            let _: () = msg_send![&*label, setTextColor: &*white];
            let _: () = msg_send![&*label, setTextAlignment: 1isize]; // centre
            let _: () = msg_send![&*label, setNumberOfLines: 2isize];
            let font: Retained<AnyObject> = msg_send![class(c"UIFont")?, systemFontOfSize: 17.0f64, weight: 0.23f64];
            let _: () = msg_send![&*label, setFont: &*font];
            let below = (height + side) / 2. - 30. + 24.;
            let _: () = msg_send![&*label, setFrame: NSRect::new(NSPoint::new(24., below), NSSize::new(width - 48., 48.))];
            let _: () = msg_send![&*view, addSubview: &*label];

            let cancel = UIButton::buttonWithType(UIButtonType::System, mtm);
            cancel.setTitle_forState(Some(&NSString::from_str("Cancel")), UIControlState::Normal);
            cancel.setTitleColor_forState(Some(&white), UIControlState::Normal);
            let bold: Retained<AnyObject> = msg_send![class(c"UIFont")?, systemFontOfSize: 17.0f64, weight: 0.3f64];
            let title: Option<Retained<AnyObject>> = msg_send![&*cancel, titleLabel];
            if let Some(title) = title {
                let _: () = msg_send![&*title, setFont: &*bold];
            }
            let safe: objc2_ui_kit::UIEdgeInsets = top.view().map(|view| view.safeAreaInsets()).unwrap_or(objc2_ui_kit::UIEdgeInsets {
                top: 47.,
                left: 0.,
                bottom: 34.,
                right: 0.,
            });
            cancel.setFrame(NSRect::new(NSPoint::new(16., safe.top + 4.), NSSize::new(90., 44.)));
            let action: Sel = sel!(cancel);
            cancel.addTarget_action_forControlEvents(Some(&delegate), action, UIControlEvents::TouchUpInside);
            view.addSubview(&cancel);

            OPEN.with(|open| open.borrow_mut().replace(Open { controller: controller.clone(), session: session.clone(), delegate }));
            top.presentViewController_animated_completion(&controller, true, None);
            // Starting the camera takes a moment, so it starts off the main thread, as AVFoundation asks.
            let session_ptr = Retained::into_raw(session) as usize;
            std::thread::spawn(move || {
                let session = session_ptr as *mut AnyObject;
                let _: () = msg_send![&*session, startRunning];
                drop(Retained::from_raw(session));
            });
        }
        Ok(())
    }
}
