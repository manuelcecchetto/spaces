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
