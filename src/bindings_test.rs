//! The runtime bindings the scripts have (PATCH.md of gpui-shell and gpui-fast, "Spaces: …" sections), held to the
//! declarations the agent reads. The vendored crates' own tests do not build from this workspace, so a binding taken
//! out, or renamed, fails here.

use gpui_kit::FontFeatures;

fn declarations() -> String {
    let components = gpui_shell::components::components().expect("the component catalog");
    gpui_shell::type_declarations(&components)
}

#[test]
fn every_binding_of_the_native_triage_is_declared() {
    let declarations = declarations();
    for expected in [
        // Pictures: cover and greys, and from the web.
        "object_fit<Self extends Element>(this: Self, fit: \"cover\" | \"contain\" | \"fill\" | \"scale_down\" | \"none\"): Self;",
        "grayscale<Self extends Element>(this: Self, on?: boolean): Self;",
        "an `https://` address whose host",
        // Drag and drop between elements, and files dropped on one.
        "draggable<Self extends Element>(this: Self, payload: unknown, handler?: (event: DragEvent, cx: Context) => void, options?: { files?: string[] }): Self;",
        "on_drop<Self extends Element>(this: Self, handler: (event: DragEvent, cx: Context) => void): Self;",
        "on_drag_move<Self extends Element>",
        "drag_over<Self extends Element>",
        "on_file_drop<Self extends Element>(this: Self, handler: (event: FileDropEvent, cx: Context) => void): Self;",
        // Scroll control.
        "export interface ScrollHandle {",
        "set_offset(x: number, y: number): void;",
        "on_scroll<Self extends Element>(this: Self, handler: (event: ScrollOffsetEvent, cx: Context) => void): Self;",
        // Text measuring, features and tracking.
        "measure_text(text: string, options?:",
        "letter_spacing<Self extends Element>(this: Self, value: number): Self;",
        "font_features<Self extends Element>(this: Self, value: string): Self;",
        // Grids with a count and a place, and one paragraph of differently styled parts.
        "grid_cols<Self extends Element>(this: Self, value: number): Self;",
        "col_span<Self extends Element>(this: Self, value: number): Self;",
        "row_start<Self extends Element>(this: Self, value: number): Self;",
        "export function rich_text(parts: ReadonlyArray<string | TextPart>): NativeElement;",
        // The button beside a field does what Enter does, and can put the keyboard in it.
        "    submit(): void;",
        // Motion of more properties.
        "\"background\" | \"border_color\" | \"text_color\" | \"padding\" | \"rotate\"",
        // Input the engine had and scripts did not.
        "on_mouse_pressure<Self extends Element>(this: Self, handler: (event: PressureEvent, cx: Context) => void): Self;",
        "on_aux_click<Self extends Element>",
        "on_mouse_exit<Self extends Element>",
        "on_back_gesture<Self extends Element>(this: Self, handler: (event: BackGestureEvent, cx: Context) => void): Self;",
    ] {
        assert!(declarations.contains(expected), "the declarations lost: {expected}");
    }
}

#[test]
fn letter_spacing_travels_in_the_font_features_and_comes_back() {
    let plain = FontFeatures::default();
    assert_eq!(plain.letter_spacing(), 0.0);
    let tracked = plain.with_letter_spacing(0.05);
    assert_eq!(tracked.letter_spacing(), 0.05);
    // A negative spacing survives the u32 the features keep it in.
    assert_eq!(plain.with_letter_spacing(-0.02).letter_spacing(), -0.02);
    // Set again, it replaces; set to 0, it is gone, so the font resolves as the plain one.
    assert_eq!(tracked.with_letter_spacing(0.1).letter_spacing(), 0.1);
    assert_eq!(tracked.with_letter_spacing(0.0), plain);
    // The other features are kept beside it, and a tracked font is not the plain font.
    let tabular = FontFeatures(std::sync::Arc::new(vec![("tnum".into(), 1)]));
    let both = tabular.with_letter_spacing(0.05);
    assert!(both.tag_value_list().contains(&("tnum".into(), 1)));
    assert_ne!(both, tabular);
}

#[test]
fn the_pointer_refuses_what_it_does_not_know() {
    assert!(!crate::pointer::apply("lock", (None, None)));
    assert!(!crate::pointer::apply("warp", (Some(f64::NAN), Some(1.0))));
}

/// The kernel's own modules, as a script sees them: the native triage's functions must stay declared (`src/native.rs`,
/// `src/theme.rs`).
#[test]
fn every_native_function_of_the_kernel_is_declared() {
    crate::theme::export();
    crate::bus::export();
    crate::native::export();
    crate::media::export();
    let declarations = declarations();
    for expected in [
        "export function menus(",
        "export function dockBadge(",
        "export function dockMenu(",
        "export function recentDocument(",
        "export function openWindow(",
        "export function placeWindow(",
        "export function windowProps(",
        "export function trayItem(",
        "export function trayMenu(",
        "export function writeClipboard(",
        "export function readClipboard(",
        "export function sound(",
        "export function accentColor(",
        "export function openAtLogin(",
        "export function hotkeys(",
        "options?: { files?: string[] }",
        // A phone's: the share sheet, a tap, where it is, the orientations it turns to (`phone.rs`).
        "export function share(what: { files?: string[]; text?: string; url?: string;",
        "export function haptic(kind:",
        "export function location(): Promise<{ latitude: number;",
        "export function orientations(which:",
        // Pixels and video (`media/mod.rs`), and bytes across the bridge.
        "export function pixels(width: number, height: number): Pixels;",
        "export function write(id: string, bytes: Uint8Array",
        "export function open(path: string,",
        "export function frame(id: string,",
        // Reading and writing files for an editor (`media/reader.rs`, `media/encode.rs`).
        "export function probe(path: string)",
        "export function frameAt(path: string, seconds: number,",
        "export function thumbnails(path: string, count: number,",
        "export function peaks(path: string,",
        "export function samples(path: string, seconds: number, length: number,",
        "export function encode(path: string,",
        "export function addFrame(id: string,",
        "export function addSound(id: string,",
        "export function finish(id: string)",
        "export function compose(",
        "| Uint8Array",
    ] {
        assert!(declarations.contains(expected), "the declarations lost: {expected}");
    }
}

#[test]
fn a_phones_functions_answer_plainly_on_a_desktop() {
    // On a Mac a tap is not played and says so; a wrong kind is refused; the share sheet and location are refused.
    assert_eq!(crate::phone::haptic("success"), Ok(false));
    assert!(crate::phone::haptic("buzz").is_err());
    assert!(crate::phone::share(Vec::new(), Some("hi".into()), None, None).is_err());
    assert!(crate::phone::locate().is_err());
}

#[test]
fn a_picture_takes_bytes_and_gives_them_back() {
    use gpui_shell::{HostArguments, HostValue};
    let media = crate::media::module();
    let made = media.call("pixels", &HostArguments::new([HostValue::from(4), HostValue::from(2)])).expect("a 4×2 picture");
    let id = made.get("id").and_then(HostValue::as_str).expect("an id").to_owned();
    assert_eq!(made.get("src").and_then(HostValue::as_str), Some(format!("pixels:{id}").as_str()));
    // A whole picture of one colour, then a red pixel at 1,1 through a rect.
    let all: Vec<u8> = [10u8, 20, 30, 255].repeat(8);
    let rect = HostValue::Object(vec![(
        "rect".into(),
        HostValue::Object(vec![("x".into(), 1.into()), ("y".into(), 1.into()), ("width".into(), 1.into()), ("height".into(), 1.into())]),
    )]);
    media.call("write", &HostArguments::new([HostValue::from(id.as_str()), HostValue::Bytes(all)])).expect("a whole write");
    media.call("write", &HostArguments::new([HostValue::from(id.as_str()), HostValue::Bytes(vec![255, 0, 0, 255]), rect])).expect("a rect write");
    let read = media.call("read", &HostArguments::new([HostValue::from(id.as_str())])).expect("a read");
    let bytes = read.as_bytes().expect("bytes back");
    assert_eq!(&bytes[..4], &[10, 20, 30, 255], "rgba in, rgba out");
    assert_eq!(&bytes[(4 + 1) * 4..(4 + 1) * 4 + 4], &[255, 0, 0, 255], "the rect landed at 1,1");
    let bgra = HostValue::Object(vec![("format".into(), "bgra".into())]);
    let read = media.call("read", &HostArguments::new([HostValue::from(id.as_str()), bgra])).expect("a bgra read");
    assert_eq!(&read.as_bytes().expect("bytes")[..4], &[30, 20, 10, 255], "bgra swaps red and blue");
    // Refused: the wrong number of bytes, a rect outside, a side of 0, a closed picture, a relative video path.
    assert!(media.call("write", &HostArguments::new([HostValue::from(id.as_str()), HostValue::Bytes(vec![0; 5])])).is_err());
    let outside = HostValue::Object(vec![(
        "rect".into(),
        HostValue::Object(vec![("x".into(), 3.into()), ("y".into(), 0.into()), ("width".into(), 2.into()), ("height".into(), 1.into())]),
    )]);
    assert!(media.call("write", &HostArguments::new([HostValue::from(id.as_str()), HostValue::Bytes(vec![0; 8]), outside])).is_err());
    assert!(media.call("pixels", &HostArguments::new([HostValue::from(0), HostValue::from(2)])).is_err());
    media.call("close", &HostArguments::new([HostValue::from(id.as_str())])).expect("close");
    assert!(media.call("read", &HostArguments::new([HostValue::from(id.as_str())])).is_err());
    assert!(media.call("open", &HostArguments::new([HostValue::from("clip.mp4")])).is_err());
}
