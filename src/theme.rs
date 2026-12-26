//! The `host` module: what only the native side can do for the app's scripts.
//!
//! The app owns its look. Its `theme.js` hands over one set of semantic tokens for light and one for dark; the host
//! applies the one the system is in, and applies the other when the system changes. Scripts read the same tokens back
//! through `cx.theme()`, and the native controls (text editing, markdown, charts) draw from them too.

use gpui_kit::component::{Theme, ThemeMode, ThemeToken};
use std::sync::Arc;

use gpui_kit::{App, Hsla, Rgba, Window, WindowAppearance};
use gpui_shell::{HostError, HostModule, HostValue};

use crate::module::to_json;
use crate::sides::Side;

const DECLARATIONS: &str = r#"
    /** One appearance's semantic tokens. Colours are `#rrggbb` or `#rrggbbaa`. Anything left out keeps its default. */
    export interface ThemeTokens {
      colors?: Partial<Record<
        | "background" | "foreground" | "surface" | "surface_foreground" | "primary" | "primary_foreground"
        | "secondary" | "secondary_foreground" | "muted" | "muted_foreground" | "accent" | "accent_foreground"
        | "destructive" | "destructive_foreground" | "border" | "input" | "ring" | "selection", string>>;
      radius?: Partial<Record<"none" | "sm" | "md" | "lg" | "xl" | "full", number>>;
      spacing?: Partial<Record<"xxs" | "xs" | "sm" | "md" | "lg" | "xl" | "xxl", number>>;
      typography?: { sans?: string; mono?: string } & Partial<Record<
        "xs" | "sm" | "md" | "lg" | "xl" | "mono_md", { size?: number; line_height?: number }>>;
    }
    /**
     * Sets the app's theme for both appearances. The host applies the one the system is in now and switches when the
     * system does. Every view is drawn again, also when no token changed: the app's own colours may have. Call it
     * from `init`, an event handler or a task, never from `render`.
     */
    export function theme(palettes: { light: ThemeTokens; dark: ThemeTokens }): void;
    /**
     * Shows a web page behind the window, under what the app draws, or none with `null`: what the open space's look
     * names as its `backdrop` (`theme.js`). `area` is where, as distances in points from the window's edges, kept as
     * it is resized, and the radius of its corners; without it, the whole window. A new page fades in over the one
     * before once it has loaded. The same page with only its fragment changed is not loaded again; `retheme`, a
     * script, is run in it instead; with another area it glides there.
     */
    export function backdrop(
      url: string | null,
      retheme?: string,
      area?: { left: number; top: number; right: number; bottom: number; radius?: number },
    ): void;
    /**
     * Says this copy of the app has what it shows. `"window"`: the app's `main.js`, once the place that was open is
     * open again with its data. A publish loads the app anew hidden behind the copy the person sees, and puts it in
     * that copy's place only then, or after ten seconds. `"stage"`: `look.js`, once the space is in, so the agent's
     * picture is taken. Call it from a task or a timer, never from `render`.
     */
    export function ready(what: "window" | "stage"): void;
    /**
     * Whether the person asked the system to reduce motion (System Settings › Accessibility › Display). `motion.js`
     * asks it: what would come in, grow or count up is then simply there, and nothing advances by itself.
     */
    export function reducedMotion(): boolean;
    /**
     * The pointer, for a game or a drawing space. `"hide"` hides it until `"show"` (moving the mouse does not bring it
     * back); `"warp"` puts it at `x`, `y` in window points, without an event, which is how an aim game turns moves
     * into deltas: read each position, then warp back to the centre. The pointer shows again when the app quits.
     * Answers whether it was done: only on a Mac, only for the window the press was in.
     */
    export function pointer(what: "hide" | "show" | "warp", x?: number, y?: number): boolean;
    /**
     * The panel under the Spaces icon in the Mac's menu bar (`tray.js`): `"close"` closes it, `"open"` closes it and
     * brings the window to the front. Does nothing elsewhere.
     */
    export function tray(what: "close" | "open"): void;
    /**
     * On a phone, the person's own pictures, videos or files, chosen in the system's pickers: several from the photo
     * library, one taken with the camera, or several files from Files, up to 100 MB each and 150 MB together. The bus
     * says `photos-chosen` `{ count }` when some were chosen in the library, before they are read. Resolves with each one's name and its bytes in base64,
     * none when they closed the picker; rejects where there is no such picker (a Mac, a camera on the simulator).
     * `files.photos` in `lib/brain.js` hands them to the Mac.
     */
    export function photos(source: "library" | "camera" | "files"): Promise<{ name: string; data: string }[]>;
    /**
     * On a phone, the system's own menu, from a clear button laid over `at` (in the window's points: an element's
     * `bounds` as a press reports them), with each item's title and SF Symbol. Resolves with the `id` of the item
     * chosen, or null when the menu went away. Rejects on a Mac and before iOS 17.4: draw a menu of your own there.
     */
    export function menu(
      at: { x: number; y: number; width: number; height: number },
      items: { id: string; title: string; symbol: string }[],
    ): Promise<string | null>;
    /**
     * On a phone, the room its own controls take at each edge (the status bar and camera at the top, the home bar
     * at the bottom), in points, which the app keeps clear, and the radius of the screen's rounded corners at the top
     * and the bottom, for shapes concentric with them (`radius - inset`); and how far the keyboard reaches up from the
     * bottom of the screen while it is up, 0 while it is down; `null` on a Mac. Every view is drawn again when any
     * of it changes.
     */
    export function phone(): { top: number; bottom: number; left: number; right: number; cornerTop: number; cornerBottom: number; keyboard: number } | null;
    /**
     * On a desktop that is a window of another computer's Spaces, that computer: `{ name }`, its name as its link
     * gave it (`null` for a link from before names), and the version of Spaces on this computer. `null` on a desktop
     * with spaces of its own, and on a phone.
     */
    export function connection(): { name: string | null; version: string } | null;
    /** Asks to connect this desktop to the computer whose link is on the clipboard, or says how to copy one. */
    export function connectFromClipboard(): void;
    /**
     * Keeps the device pairing named by a pasted link. A personal desktop stays on its own home.
     * Rejects a text that is not such a link, saying so.
     */
    export function connect(link: string): void;
    /** Makes this desktop its own Spaces again, with its own spaces, and starts it again. */
    export function disconnect(): void;
    /**
     * Whether this window is a Spaces of its own served by another computer's brain: a phone, or a desktop connected
     * to one (`connection()`). What a press sets off then happens here, by this window: `save` and `open` for a file
     * of that computer, `pick` for this computer's file dialog. `lib/bus.js` has `away()` and `openFile` for it.
     */
    export function away(): boolean;
    /** Whether this copy is connected to its computer. Always true on the computer itself. */
    export function linked(): boolean;
    /**
     * Keeps a file on this computer: `data` is its bytes in base64, `name` its own name (any folder in it is dropped).
     * `"downloads"` writes it to the person's Downloads under a free name ("Diet 2.pdf"); `"opened"` keeps a copy
     * only to look at, gone at the next start. Resolves with where it is.
     */
    export function save(name: string, data: string, where: "downloads" | "opened"): Promise<string>;
    /**
     * Opens a file of this computer in the app for it; what would run (an app, a script) is only shown in its folder.
     * On a phone the file is shown in QuickLook over the app (its share button in the bar), or offered to share when
     * QuickLook cannot show it.
     */
    export function open(path: string): void;
    /** Shows a file of this computer in Finder or Explorer, selected. On a phone, which has no Finder: the share sheet. */
    export function reveal(path: string): void;
    /**
     * On a phone, the system's share sheet: `files` (paths on this phone, as `save` answers them), `text` and `url`
     * offered to other apps, AirDrop, Mail and Save to Files. `at` is the element it comes from, in the window's
     * points, where an iPad points its popover. Resolves with whether something was done and by which activity
     * (`"com.apple.UIKit.activity.Mail"`), `null` when closed. Rejects on a desktop.
     */
    export function share(what: { files?: string[]; text?: string; url?: string; at?: { x: number; y: number; width: number; height: number } }): Promise<{ done: boolean; activity: string | null }>;
    /**
     * On an iPhone with iOS 26 or later, lays the system's own Liquid Glass tab bar over the bottom of the window, with
     * these tabs (the app's own icon, an SVG of its assets, else an SF Symbol) and the chosen one marked; a press on a tab posts `tab-bar` `{ id }` on the bus.
     * `null` takes it away. Answers whether the system's bar is what shows: false on a desktop and before iOS 26, where
     * the app draws its own.
     */
    export type BarItem = { id: string; label: string; icon?: string; symbol?: string; badge?: string };
    export function barActions(): boolean;
    export function tabBar(bar: { items: BarItem[]; selected?: string; hidden?: boolean; inset?: number; action?: BarItem; leading?: BarItem; trailing?: BarItem } | null): boolean;
    /**
     * On a phone, one tap of the Taptic Engine: an impact ("light", "medium", "heavy", "soft", "rigid"), a
     * notification ("success", "warning", "error") or the tick of a selection. Answers whether it was played: false
     * on a desktop. Throws for another kind.
     */
    export function haptic(kind: "light" | "medium" | "heavy" | "soft" | "rigid" | "success" | "warning" | "error" | "selection"): boolean;
    /**
     * On a phone, where it is now, once: the first time the system asks the person (while the app is in use only).
     * Resolves with degrees, metres and the time it was measured (ms since 1970); rejects when they said no, when it
     * cannot be found, and on a desktop.
     */
    /**
     * On a phone, the orientations the app may turn to: "portrait", "landscape" (either way), "landscapeLeft",
     * "landscapeRight". Portrait alone until a script says otherwise; the window turns at once when the one it is in
     * is no longer allowed, and every view is laid out again at the new size. Nothing on a desktop.
     */
    export function orientations(which: ("portrait" | "landscape" | "landscapeLeft" | "landscapeRight")[]): void;
    export function location(): Promise<{ latitude: number; longitude: number; accuracy: number; altitude: number; at: number }>;
    /**
     * This computer's dialog for choosing files, for a window served by another computer: resolves with each file's
     * name and its bytes in base64 (none when the dialog was closed), which `files.receive` hands to the brain. A
     * file over 100 MB is left out. `files.pick` in `lib/brain.js` is the way to use it.
     */
    export function pick(options?: { multiple?: boolean; prompt?: string }): Promise<{ name: string; data: string }[]>;
    /**
     * The sides a desktop window can show: `showing` is "here" (this computer's own Spaces) or "there" (the computer
     * it is paired with), and `there` that computer's name, `null` when none is paired. `null` on a phone.
     */
    export function sides(): { showing: "here" | "there"; there: string | null } | null;
    /**
     * Legacy host selection for client-only windows. Cannot leave a personal desktop.
     */
    export function switchTo(side: "here" | "there"): void;
    /**
     * This computer's own Spaces (`kind` "here", on a desktop) and each computer it is
     * paired with ("there"), by the name its link gave. `showing` is the id of the one this copy of the app is of.
     * `connected` says whether that computer answers now; `paired` is false for one that forgot this device.
     */
    export function spaces(): {
      showing: string;
      /** A personal home stays in the window on pairing. Absent on older hosts that replace it. */
      personal: boolean;
      list: { id: string; name: string; kind: "here" | "there"; connected: boolean; paired: boolean }[];
    };
    /**
     * Select a paired host on a client-only window. Cannot leave a personal desktop.
     */
    export function show(id: string): void;
    /** Ask the phone to present conversations across pairings, without exposing another app's titles. */
    /**
     * The spaces paired computers show on this device (`spaces.showOn` there): which side holds each, its name and
     * icon, full-sheet hint (fill), nearest shared parent (within) on that side, and whether that computer answers now. A `shown` message on the bus says it changed.
     * Draw one with `SpaceFrom(SpaceFromState(side, "spaces/<space>/main.js"))`.
     */
    export function shown(): { side: string; source: string | null; sideName: string; space: string; name: string; icon: string | null; fill: boolean; within: string | null; online: boolean }[];
    /** Forgets a paired computer of `spaces()`: its connection ends and the copy of its app goes. */
    export function forget(id: string): void;
    /** On a phone, opens the camera to read another computer's code (Settings › Devices there) and pairs with it. */
    export function scanPairing(): void;
"#;

/// The app's tokens for each appearance, as the `{ "tokens": … }` documents the theme reads, and the colour behind
/// selected text, which those documents cannot carry (gpui-component's semantic theme has no `selection`).
#[derive(Default)]
struct Palettes {
    light: Option<String>,
    dark: Option<String>,
    light_selection: Option<Hsla>,
    dark_selection: Option<Hsla>,
}

thread_local! {
    /// What each Spaces the window can show asked for, by its side's id ("" for a run with no sides, a check): the
    /// window wears the tokens of the one in sight, and keeps the others' for when they are (`shown_changed`).
    static PALETTES: std::cell::RefCell<std::collections::HashMap<String, Palettes>> = Default::default();
    /// The system's tab bar each side asked for last (`host.tabBar`), the same way: there is one on the screen, and a
    /// copy of an app running behind another side's must not leave its bar over the one in sight.
    static BARS: std::cell::RefCell<std::collections::HashMap<String, Option<crate::phone::TabBar>>> = Default::default();
    /// The backdrop each side asked for last, the same way.
    static BACKDROPS: std::cell::RefCell<std::collections::HashMap<String, (Option<String>, Option<String>, Option<crate::backdrop::Area>)>> = Default::default();
}

/// The id a side's tokens and backdrop are kept under.
fn key(side: &Option<Arc<Side>>) -> String {
    side.as_ref().map(|side| side.id.clone()).unwrap_or_default()
}

/// Paired slots are reusable. No native controls or palette from an earlier occupant may survive.
pub fn retire(side: &Side) {
    PALETTES.with_borrow_mut(|styles| { styles.remove(&side.id); });
    BARS.with_borrow_mut(|bars| { bars.remove(&side.id); });
    BACKDROPS.with_borrow_mut(|backdrops| { backdrops.remove(&side.id); });
}

/// Whether what a copy of this side asks of the window applies now: it is the one in sight, or there are no sides.
fn in_sight(side: &Option<Arc<Side>>) -> bool {
    side.as_ref().is_none_or(|side| side.shown() || crate::sides::shown().is_none())
}

/// The window shows another side: it wears that side's tokens and backdrop, and every view is drawn again.
pub fn shown_changed(cx: &mut App) {
    apply(cx);
    gpui_shell::repaint_scripts(cx);
    let id = key(&crate::sides::shown());
    // The bar of the side in sight, or none when it never asked for one (an app that draws its own).
    let bar = BARS.with_borrow(|kept| kept.get(&id).cloned().flatten());
    if let Err(error) = crate::phone::tab_bar(bar) {
        eprintln!("spaces: {error}");
    }
    let (url, retheme, area) = BACKDROPS.with_borrow(|kept| kept.get(&id).cloned()).unwrap_or_default();
    crate::backdrop::set(url, retheme, area, cx);
}

fn document(palettes: &HostValue, appearance: &str) -> Option<String> {
    let tokens = to_json(palettes.get(appearance)?);
    Some(serde_json::json!({ "tokens": tokens }).to_string())
}

/// An appearance's `colors.selection`, `#rrggbb` or `#rrggbbaa`.
fn selection(palettes: &HostValue, appearance: &str) -> Option<Hsla> {
    let tokens = to_json(palettes.get(appearance)?);
    let hex = tokens["colors"]["selection"].as_str()?;
    Rgba::try_from(hex).ok().map(Hsla::from)
}

/// Applies the palette of the system's current appearance over that appearance's base theme.
pub fn apply(cx: &mut App) {
    let dark = matches!(cx.window_appearance(), WindowAppearance::Dark | WindowAppearance::VibrantDark);
    // Loading the mode's base theme first means a token the app dropped goes back to its default.
    Theme::change(if dark { ThemeMode::Dark } else { ThemeMode::Light }, None, cx);
    // A phone's clock and battery stand on the app: light on the dark appearance, dark on the light one.
    #[cfg(target_os = "ios")]
    gpui_ios::ios::set_status_bar_style(if dark { gpui_ios::StatusBarContentStyle::Light } else { gpui_ios::StatusBarContentStyle::Dark });
    let id = key(&crate::sides::shown());
    let Some((document, selection)) = PALETTES.with_borrow(|kept| {
        let palettes = kept.get(&id)?;
        let document = if dark { palettes.dark.clone() } else { palettes.light.clone() }?;
        Some((document, if dark { palettes.dark_selection } else { palettes.light_selection }))
    }) else {
        return;
    };
    Theme::update(cx, |theme| {
        if let Err(error) = theme.apply_semantic_config_str(&document) {
            tracing::error!(target: "gpui_kit::shell::script", "host.theme was given tokens it cannot read: {error}");
        }
        if let Some(color) = selection {
            theme.selection = color;
            theme.tokens.selection = ThemeToken::new(color, color.into());
        }
    });
}

/// The disconnected phone checker shares only the palette, not the host's other powers.
pub fn themed(theming: Option<Arc<Side>>) -> HostModule {
    HostModule::new("host")
        .function("theme", move |arguments| {
            if theming.as_ref().is_some_and(|side| side.brain.closed() || side.brain.forgotten()) { return Ok(HostValue::Null); }
            let palettes = arguments.value(0)?;
            let next = Palettes {
                light: document(palettes, "light"),
                dark: document(palettes, "dark"),
                light_selection: selection(palettes, "light"),
                dark_selection: selection(palettes, "dark"),
            };
            PALETTES.with_borrow_mut(|kept| kept.insert(key(&theming), next));
            // A copy loading behind another side's keeps its tokens for when it takes the window.
            if !in_sight(&theming) {
                return Ok(HostValue::Null);
            }
            gpui_shell::with_current_app(|cx| {
                apply(cx);
                // A space's look can differ from the last only in colours the scripts keep (`window`, `pane`), which
                // no native token carries, so the views are told to draw again regardless.
                gpui_shell::repaint_scripts(cx);
            })
            .ok_or_else(|| HostError::new("host.theme must be called from a script"))?;
            Ok(HostValue::Null)
        })
}

pub fn export() {
    gpui_shell::export_module(module(None)).expect("`host` is not a reserved module name");
}

/// The module for one of the Spaces a window can show (`sides.rs`): what a copy of that side's app asks of the window
/// (its theme, its backdrop) applies while it is the one in sight. `None` is a run with no sides, such as a check.
pub fn module(side: Option<Arc<Side>>) -> HostModule {
    let personal = crate::DESKTOP && side.as_ref().is_some_and(|side| side.here);
    let connection = side.clone();
    let embedded = side.as_ref().is_some_and(|s| s.brain.passed());
    let (theming, behind, whose, linked, sided, switching, leaving, listed, barred) =
        (side.clone(), side.clone(), side.clone(), side.clone(), side.clone(), side.clone(), side.clone(), side.clone(), side.clone());
    themed(theming)
        .declarations(DECLARATIONS)
        .function("backdrop", move |arguments| {
            if behind.as_ref().is_some_and(|side| side.brain.closed() || side.brain.forgotten()) { return Ok(HostValue::Null); }
            let url = to_json(arguments.value(0)?);
            let url = match url {
                serde_json::Value::Null => None,
                serde_json::Value::String(url) => Some(url),
                _ => return Err(HostError::new("host.backdrop takes an address or null")),
            };
            let retheme = arguments.value(1).ok().map(to_json).and_then(|script| script.as_str().map(str::to_owned));
            let area = arguments.value(2).ok().map(to_json).filter(serde_json::Value::is_object).map(|area| {
                let side = |name: &str| area[name].as_f64().unwrap_or(0.).max(0.);
                crate::backdrop::Area { left: side("left"), top: side("top"), right: side("right"), bottom: side("bottom"), radius: side("radius") }
            });
            BACKDROPS.with_borrow_mut(|kept| kept.insert(key(&behind), (url.clone(), retheme.clone(), area)));
            if !in_sight(&behind) {
                return Ok(HostValue::Null);
            }
            gpui_shell::with_current_app(|cx| crate::backdrop::set(url, retheme, area, cx))
                .ok_or_else(|| HostError::new("host.backdrop must be called from a script"))?;
            Ok(HostValue::Null)
        })
        .function("ready", move |arguments| {
            let what = to_json(arguments.value(0)?);
            let what = what.as_str().ok_or_else(|| HostError::new("host.ready takes \"window\" or \"stage\""))?.to_owned();
            if what == "window" && let Some(side) = &side { side.listening(); }
            gpui_shell::with_current_app(|cx| crate::ready::signal(&what, side.as_ref(), cx))
                .ok_or_else(|| HostError::new("host.ready must be called from a script"))?;
            Ok(HostValue::Null)
        })
        .function("reducedMotion", |_| Ok(HostValue::Bool(crate::appearance::reduced_motion())))
        .function("pointer", |arguments| {
            let what = arguments.string(0)?.to_owned();
            let number = |index: usize| arguments.get(index).map(to_json).and_then(|value| value.as_f64());
            let at = (number(1), number(2));
            Ok(HostValue::Bool(crate::pointer::apply(&what, at)))
        })
        .function("tray", |arguments| {
            #[cfg(target_os = "macos")]
            match arguments.string(0)? {
                "close" => drop(crate::tray::ASKS.0.try_send(crate::tray::Ask::Close)),
                "open" => drop(crate::tray::ASKS.0.try_send(crate::tray::Ask::Open)),
                _ => {}
            }
            #[cfg(not(target_os = "macos"))]
            let _ = arguments;
            Ok(HostValue::Null)
        })
        .async_function("photos", |arguments| {
            let source = to_json(arguments.value(0)?).as_str().unwrap_or("library").to_owned();
            let picked = crate::photos::pick(&source).map_err(|error| {
                tracing::warn!("host.photos: {error}");
                HostError::new(error)
            })?;
            Ok(async move {
                use base64::Engine as _;
                let photos = picked.recv().await.unwrap_or_default();
                Ok(HostValue::Array(
                    photos
                        .into_iter()
                        .map(|(name, bytes)| {
                            HostValue::Object(vec![
                                ("name".into(), HostValue::Str(name)),
                                ("data".into(), HostValue::Str(base64::engine::general_purpose::STANDARD.encode(bytes))),
                            ])
                        })
                        .collect(),
                ))
            })
        })
        .async_function("menu", |arguments| {
            // On a phone, the system's own menu from a clear button over `at` (the drawn "+"), its items
            // [{ id, title, symbol }]. Resolves with the id chosen, or null.
            let at = to_json(arguments.value(0)?);
            let items = to_json(arguments.value(1)?);
            let number = |key: &str| at[key].as_f64().unwrap_or(0.);
            let at = [number("x"), number("y"), number("width"), number("height")];
            let items = items
                .as_array()
                .into_iter()
                .flatten()
                .map(|item| {
                    let text = |key: &str| item[key].as_str().unwrap_or_default().to_owned();
                    (text("id"), text("title"), text("symbol"))
                })
                .collect();
            let chosen = crate::photos::menu(at, items).map_err(HostError::new)?;
            Ok(async move { Ok(chosen.recv().await.ok().flatten().map(HostValue::Str).unwrap_or(HostValue::Null)) })
        })
        .function("linked", move |_| Ok(HostValue::Bool(connection.as_ref().is_none_or(|s| s.here || s.brain.connected()))))
        .function("away", move |_| Ok(HostValue::Bool(whose.as_ref().map_or(!crate::DESKTOP, |side| !side.here))))
        .async_function("save", |arguments| {
            use base64::Engine as _;
            let name = arguments.string(0)?.to_owned();
            let bytes = base64::engine::general_purpose::STANDARD
                .decode(arguments.string(1)?)
                .map_err(|_| HostError::new("host.save takes the file's bytes in base64"))?;
            let downloads = match arguments.string(2)? {
                "downloads" => true,
                "opened" => false,
                other => return Err(HostError::new(format!("host.save keeps a file in \"downloads\" or \"opened\", not {other:?}"))),
            };
            Ok(async move {
                let kept = if downloads { crate::local::download(&name, &bytes) } else { crate::local::keep(&name, &bytes) };
                kept.map(|path| HostValue::Str(path.to_string_lossy().into_owned()))
                    .map_err(|error| HostError::new(format!("{name} could not be kept on this computer: {error}")))
            })
        })
        .function("open", |arguments| {
            crate::local::open(arguments.string(0)?.into());
            Ok(HostValue::Null)
        })
        .function("reveal", |arguments| {
            crate::local::reveal(arguments.string(0)?.into());
            Ok(HostValue::Null)
        })
        .async_function("share", |arguments| {
            let what = arguments.get(0).map(to_json).unwrap_or_default();
            let files = what["files"].as_array().into_iter().flatten().filter_map(|file| file.as_str().map(std::path::PathBuf::from)).collect();
            let text = |key: &str| what[key].as_str().map(str::to_owned);
            let at = what["at"].is_object().then(|| ["x", "y", "width", "height"].map(|key| what["at"][key].as_f64().unwrap_or(0.)));
            let shared = crate::phone::share(files, text("text"), text("url"), at).map_err(HostError::new)?;
            Ok(async move {
                let (done, activity) = shared.recv().await.unwrap_or((false, None));
                Ok(HostValue::Object(vec![
                    ("done".into(), HostValue::Bool(done)),
                    ("activity".into(), activity.map_or(HostValue::Null, HostValue::Str)),
                ]))
            })
        })
        .function("orientations", |arguments| {
            let which = to_json(arguments.value(0)?);
            let mask = orientation_mask(which.as_array().into_iter().flatten().filter_map(serde_json::Value::as_str))
                .map_err(HostError::new)?;
            #[cfg(target_os = "ios")]
            gpui_ios::ios::set_orientations(mask);
            #[cfg(not(target_os = "ios"))]
            let _ = mask;
            Ok(HostValue::Null)
        })
        .function("barActions", |_| Ok(HostValue::Bool(crate::phone::tab_bar_shows())))
        .function("tabBar", move |arguments| {
            if barred.as_ref().is_some_and(|side| side.brain.closed() || side.brain.forgotten()) { return Ok(HostValue::Null); }
            let asked = to_json(arguments.value(0)?);
            let bar = if asked.is_null() { None } else { Some(serde_json::from_value::<crate::phone::TabBar>(asked).map_err(|error| HostError::new(format!("host.tabBar takes {{ items: [{{ id, label, symbol?, badge? }}], selected?, hidden? }} or null: {error}")))?) };
            BARS.with_borrow_mut(|kept| kept.insert(key(&barred), bar.clone()));
            // A copy behind another side's keeps its bar for when it takes the window, and is told whether it will show.
            if !in_sight(&barred) {
                return Ok(HostValue::Bool(bar.is_some() && crate::phone::tab_bar_shows()));
            }
            crate::phone::tab_bar(bar).map(HostValue::Bool).map_err(HostError::new)
        })
        .function("haptic", |arguments| crate::phone::haptic(arguments.string(0)?).map(HostValue::Bool).map_err(HostError::new))
        .async_function("location", |_| {
            let asked = crate::phone::locate().map_err(HostError::new)?;
            Ok(async move {
                let place = asked.recv().await.map_err(|_| HostError::new("the location was not answered"))?.map_err(HostError::new)?;
                Ok(HostValue::Object(vec![
                    ("latitude".into(), HostValue::Number(place.latitude)),
                    ("longitude".into(), HostValue::Number(place.longitude)),
                    ("accuracy".into(), HostValue::Number(place.accuracy)),
                    ("altitude".into(), HostValue::Number(place.altitude)),
                    ("at".into(), HostValue::Number(place.at)),
                ]))
            })
        })
        .async_function("pick", |arguments| {
            let options = arguments.get(0).map(to_json).unwrap_or_default();
            let chosen = crate::local::pick(options["multiple"].as_bool().unwrap_or(true), options["prompt"].as_str().map(str::to_owned));
            Ok(async move {
                let paths = chosen.recv().await.map_err(|_| HostError::new("the dialog did not open"))?.map_err(HostError::new)?;
                Ok(HostValue::Array(
                    crate::local::read(&paths)
                        .into_iter()
                        .map(|(name, data)| HostValue::Object(vec![("name".into(), HostValue::Str(name)), ("data".into(), HostValue::Str(data))]))
                        .collect(),
                ))
            })
        })
        .function("connection", move |_| {
            let Some(side) = linked.as_ref().filter(|side| crate::DESKTOP && !side.here) else { return Ok(HostValue::Null) };
            Ok(HostValue::Object(vec![
                ("name".into(), HostValue::Str(side.name())),
                ("version".into(), HostValue::Str(env!("CARGO_PKG_VERSION").into())),
            ]))
        })
        .function("connectFromClipboard", move |_| {
            if embedded { return Err(HostError::new("Only the phone’s chosen computer can manage pairings.")); }
            // Answered after the script's turn (`Kernel::asked`): the question is a window of the system's.
            crate::sides::ask(crate::sides::Ask::Clipboard);
            Ok(HostValue::Null)
        })
        .function("connect", move |arguments| {
            if embedded { return Err(HostError::new("Only the phone’s chosen computer can manage pairings.")); }
            let link = to_json(arguments.value(0)?);
            let pairing = link
                .as_str()
                .and_then(|link| crate::remote::Pairing::from_link(link.trim()))
                .ok_or_else(|| HostError::new("That is not a Spaces link. It starts with spaces://pair#. Copy it again on the other computer."))?;
            crate::sides::ask(crate::sides::Ask::Connect(pairing, false));
            Ok(HostValue::Null)
        })
        // The two-sided switcher of a copy of the app from before `spaces()`: this computer's own, and one other.
        .function("sides", move |_| {
            let Some(side) = sided.as_ref().filter(|_| crate::DESKTOP) else { return Ok(HostValue::Null) };
            let there = if side.here { crate::sides::all().into_iter().find(|one| !one.here) } else { Some(side.clone()) };
            Ok(HostValue::Object(vec![
                ("showing".into(), HostValue::Str(if side.here { "here" } else { "there" }.into())),
                ("there".into(), there.map_or(HostValue::Null, |there| HostValue::Str(there.name()))),
            ]))
        })
        .function("switchTo", move |arguments| {
            let to = match to_json(arguments.value(0)?).as_str() {
                Some("here") => crate::sides::here(),
                Some("there") => switching.clone().filter(|side| !side.here).or_else(|| crate::sides::all().into_iter().find(|one| !one.here)),
                _ => return Err(HostError::new("host.switchTo takes \"here\" or \"there\"")),
            };
            if let Some(to) = to {
                crate::sides::ask(crate::sides::Ask::Show(to.id.clone()));
            }
            Ok(HostValue::Null)
        })
        .function("disconnect", move |_| {
            if let Some(side) = leaving.as_ref().filter(|side| !side.here) {
                crate::sides::ask(crate::sides::Ask::Forget(side.id.clone()));
            }
            Ok(HostValue::Null)
        })
        .function("spaces", move |_| {
            let list = crate::sides::all()
                .into_iter()
                .filter(|_| !embedded)
                .map(|side| {
                    HostValue::Object(vec![
                        ("id".into(), HostValue::Str(side.id.clone())),
                        ("name".into(), HostValue::Str(side.name())),
                        ("kind".into(), HostValue::Str(if side.here { "here" } else { "there" }.into())),
                        ("connected".into(), HostValue::Bool(side.brain.connected())),
                        ("paired".into(), HostValue::Bool(side.paired())),
                    ])
                })
                .collect();
            let showing = listed.as_ref().map(|side| side.id.clone()).or_else(|| crate::sides::shown().map(|side| side.id.clone())).unwrap_or_default();
            Ok(HostValue::Object(vec![
                ("showing".into(), HostValue::Str(showing)),
                ("personal".into(), HostValue::Bool(listed.as_ref().is_some_and(|side| side.here))),
                ("list".into(), HostValue::Array(list)),
            ]))
        })
        .function("shown", move |_| {
            // Every paired computer's spaces shown on this device, with which side holds each and whether it answers.
            // Not the side the window shows: its spaces are the window's own already (a phone's chosen computer).
            let mounted = crate::sides::shown().map(|side| side.id.clone());
            let list = crate::sides::sources()
                .into_iter()
                .filter(|_| !embedded)
                .filter(|side| !side.here && Some(&side.id) != mounted.as_ref())
                .flat_map(|side| {
                    // Reusing a client slot must not transfer its sidebar preferences. Same opaque
                    // identity as local storage; don't hand other mounted apps an identifier.
                    let source = personal.then(|| side.data.file_name()?.to_str().map(str::to_owned)).flatten();
                    let rows = side.shown.lock().unwrap().as_array().cloned().unwrap_or_default();
                    rows.into_iter().filter_map(move |row| {
                        let space = row["space"].as_str()?.to_owned();
                        Some(HostValue::Object(vec![
                            ("side".into(), HostValue::Str(side.id.clone())),
                            ("sideName".into(), HostValue::Str(side.name())),
                            ("source".into(), source.clone().map_or(HostValue::Null, HostValue::Str)),
                            ("space".into(), HostValue::Str(space.clone())),
                            ("name".into(), HostValue::Str(row["name"].as_str().unwrap_or(&space).to_owned())),
                            ("icon".into(), row["icon"].as_str().map_or(HostValue::Null, |icon| HostValue::Str(icon.to_owned()))),
                            ("fill".into(), HostValue::Bool(row["fill"] == true)),
                            ("within".into(), row["within"].as_str().map_or(HostValue::Null, |id| HostValue::Str(id.to_owned()))),
                            ("online".into(), HostValue::Bool(side.brain.connected())),
                        ]))
                    }).collect::<Vec<_>>()
                })
                .collect();
            Ok(HostValue::Array(list))
        })
        .function("show", move |arguments| {
            if embedded { return Err(HostError::new("Only the phone’s chosen computer can manage pairings.")); }
            crate::sides::ask(crate::sides::Ask::Show(arguments.string(0)?.to_owned()));
            Ok(HostValue::Null)
        })
        .function("forget", move |arguments| {
            if embedded { return Err(HostError::new("Only the phone’s chosen computer can manage pairings.")); }
            crate::sides::ask(crate::sides::Ask::Forget(arguments.string(0)?.to_owned()));
            Ok(HostValue::Null)
        })
        .function("scanPairing", move |_| {
            if embedded { return Err(HostError::new("Only the phone’s chosen computer can manage pairings.")); }
            crate::sides::ask(crate::sides::Ask::Scan);
            Ok(HostValue::Null)
        })
        .function("phone", |_| {
            // A phone stage of the agent's look (`kernel::open_stage` with `phone`) answers as an iPhone does.
            let staged = gpui_shell::with_current(|window, _| posed(window.window_handle())).flatten();
            if crate::DESKTOP && staged.is_none() {
                return Ok(HostValue::Null);
            }
            Ok(phone_edges(staged.unwrap_or_else(|| SAFE_AREA.with(std::cell::Cell::get))))
        })
}

pub fn phone_edges(area: [f32; 7]) -> HostValue {
    let [top, bottom, left, right, corner_top, corner_bottom, keyboard] = area;
    HostValue::Object(vec![
        ("top".into(), HostValue::Number(top.into())),
        ("bottom".into(), HostValue::Number(bottom.into())),
        ("left".into(), HostValue::Number(left.into())),
        ("right".into(), HostValue::Number(right.into())),
        ("cornerTop".into(), HostValue::Number(corner_top.into())),
        ("cornerBottom".into(), HostValue::Number(corner_bottom.into())),
        ("keyboard".into(), HostValue::Number(keyboard.into())),
    ])
}

/// `UIInterfaceOrientationMask` for what `host.orientations` names: portrait 2, landscape right 8, landscape left 16.
/// Nothing named is portrait, as the app was.
fn orientation_mask<'a>(which: impl Iterator<Item = &'a str>) -> Result<usize, String> {
    let mut mask = 0;
    for one in which {
        mask |= match one {
            "portrait" => 1 << 1,
            "landscape" => (1 << 3) | (1 << 4),
            "landscapeRight" => 1 << 3,
            "landscapeLeft" => 1 << 4,
            other => return Err(format!("host.orientations takes portrait, landscape, landscapeLeft or landscapeRight, not {other:?}")),
        };
    }
    Ok(if mask == 0 { 1 << 1 } else { mask })
}

#[cfg(test)]
mod orientation_tests {
    #[test]
    fn orientations_are_portrait_unless_asked() {
        assert_eq!(super::orientation_mask([].into_iter()), Ok(2));
        assert_eq!(super::orientation_mask(["portrait", "landscape"].into_iter()), Ok(2 | 8 | 16));
        assert_eq!(super::orientation_mask(["landscapeLeft"].into_iter()), Ok(16));
        assert!(super::orientation_mask(["sideways"].into_iter()).is_err());
    }
}

/// The safe area an iPhone 17 Pro has, standing: top, bottom, left, right, then the radius of the screen's corners at
/// the top and the bottom, and the keyboard's height (down). A phone stage answers `host.phone()` with it.
pub const IPHONE: [f32; 7] = [62., 34., 0., 0., 55., 55., 0.];

thread_local! {
    /// The windows that answer `host.phone()` as a phone does, with what they answer: the agent's phone stages.
    static POSED: std::cell::RefCell<Vec<(gpui_kit::AnyWindowHandle, [f32; 7])>> = const { std::cell::RefCell::new(Vec::new()) };
}

/// Makes a window answer `host.phone()` as a phone with `area`, or as itself again with `None`.
pub fn pose(window: gpui_kit::AnyWindowHandle, area: Option<[f32; 7]>) {
    POSED.with_borrow_mut(|posed| {
        posed.retain(|(one, _)| *one != window);
        if let Some(area) = area {
            posed.push((window, area));
        }
    });
}

fn posed(window: gpui_kit::AnyWindowHandle) -> Option<[f32; 7]> {
    POSED.with_borrow(|posed| posed.iter().find(|(one, _)| *one == window).map(|(_, area)| *area))
}

thread_local! {
    /// The phone's safe area, top, bottom, left and right, then the radius of the screen's corners at the top and
    /// the bottom, and how far the keyboard reaches up from the bottom, kept as the window reports them (`kernel.rs`).
    static SAFE_AREA: std::cell::Cell<[f32; 7]> = const { std::cell::Cell::new([0.; 7]) };
}

/// Keeps the window's safe area and the keyboard's height for `host.phone`; true when either changed.
pub fn keep_safe_area(window: &Window) -> bool {
    let insets = window.insets();
    let (area, corners) = (insets.safe_area, insets.corner_radii);
    let next = [
        f32::from(area.top),
        f32::from(area.bottom),
        f32::from(area.left),
        f32::from(area.right),
        f32::from(corners.top_left.max(corners.top_right)),
        f32::from(corners.bottom_left.max(corners.bottom_right)),
        f32::from(insets.ime.bottom).round(),
    ];
    SAFE_AREA.with(|kept| kept.replace(next) != next)
}
