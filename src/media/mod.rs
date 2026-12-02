//! Pictures and video for scripts, drawn natively: the `media` module.
//!
//! Two building blocks, with no opinion on what a space makes of them:
//!
//! - **Pixels**: a picture held in memory that a script writes bytes into (a canvas of its own, an edited photo, a
//!   chart drawn pixel by pixel) and reads back. `image(px.src)` draws it.
//! - **A video**: a player of a file (open, play, pause, seek, speed, volume) whose current frame `image(video.src)`
//!   draws, and whose frame a script can read as bytes. Decoded by alhazen-core: the system's decoders where there are
//!   some (VideoToolbox, Media Foundation, NVDEC, VA-API), pure-Rust ones for AV1, VP9 and ProRes, and the person's own
//!   ffmpeg for the rest. No FFmpeg is linked or shipped.
//!
//! Both go through GPUI's image atlas, so they are clipped, rounded, fitted and pictured by `look` like any image, on
//! every platform. A new frame is a new atlas image and the one before is dropped a few frames later.
//!
//! Each picture and video belongs to the copy of the app whose script made it: when that copy is freed (a publish,
//! another computer's Spaces shown instead) they are closed within two seconds, so a video does not play on unheard.

#[cfg(not(target_os = "ios"))]
mod compose;
#[cfg(not(target_os = "ios"))]
mod encode;
#[cfg(not(target_os = "ios"))]
mod reader;

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Weak;
use std::sync::Arc;

use gpui_kit::*;
use gpui_shell::{HostArguments, HostError, HostModule, HostValue, ShellRuntime};

const DECLARATIONS: &str = r#"
    /** A picture held in memory. `image(px.src)` draws it, and draws it again after each `write`. */
    export interface Pixels {
      id: string;
      /** What `image()` is given: `pixels:<id>`. */
      src: string;
      width: number;
      height: number;
    }
    /** Where in a picture, in its pixels. The whole picture when left out. */
    export interface Rect {
      x: number;
      y: number;
      width: number;
      height: number;
    }
    /**
     * A new picture `width` by `height` (at most 8192 each), transparent until written. It lasts until `close`, or
     * until the copy of the app that made it is replaced by a publish.
     */
    export function pixels(width: number, height: number): Pixels;
    /**
     * Writes 4 bytes a pixel, row after row, into the picture (or into `rect` of it), copied at once: `bytes` can be
     * changed and written again. `format` is "rgba" (what a canvas or a decoder usually gives; the default) or "bgra".
     */
    export function write(id: string, bytes: Uint8Array | Uint8ClampedArray | ArrayBuffer, options?: { rect?: Rect; format?: "rgba" | "bgra" }): void;
    /** The picture's pixels (or `rect`'s), 4 bytes each in `format` ("rgba" unless said), row after row. */
    export function read(id: string, options?: { rect?: Rect; format?: "rgba" | "bgra" }): Uint8Array;

    /** A video being played. `image(video.src)` draws its current frame, also while paused. */
    export interface Video {
      id: string;
      /** What `image()` is given: `video:<id>`. */
      src: string;
    }
    /**
     * Opens a video (or a sound) file of this computer by its full path, such as an upload's `path`. It opens in the
     * background: `state(id).state` is "loading" until it can play, then "paused" (or "playing" with `autoplay`).
     * `maxWidth`/`maxHeight` scale frames down as they are decoded, for a small preview of a large video.
     */
    export function open(path: string, options?: { autoplay?: boolean; muted?: boolean; volume?: number; speed?: number; maxWidth?: number; maxHeight?: number }): Video;
    export function play(id: string): void;
    export function pause(id: string): void;
    /** Goes to `seconds`, to the exact frame. While paused, the frame there is shown once it is decoded. */
    export function seek(id: string, seconds: number): void;
    /** Playback speed, 0.25 to 4 (1 is normal); the sound keeps its pitch. */
    export function speed(id: string, speed: number): void;
    /** Volume, 0 to 1, and whether it is muted. */
    export function volume(id: string, volume: number, muted?: boolean): void;
    /** Scales frames down to fit this size as they are decoded (null: full size). */
    export function fit(id: string, width: number | null, height?: number | null): void;
    export interface VideoState {
      state: "loading" | "buffering" | "playing" | "paused" | "ended" | "error";
      /** Why it failed, when `state` is "error": a file that is not there, a format no decoder here takes. */
      error: string | null;
      /** Seconds. */
      position: number;
      /** Seconds, or null while loading or for a stream with no end. */
      duration: number | null;
      /** The video's own size, or 0 for a sound or while loading. */
      width: number;
      height: number;
      speed: number;
      volume: number;
      muted: boolean;
      hasAudio: boolean;
      /** Which decoder plays it ("native", "videotoolbox", "media-foundation", "ffmpeg-cli", …). */
      decoder: string | null;
      /** Frames decoded too late to be shown. */
      dropped: number;
    }
    /** Where the video is now. Ask on a timer while it plays, for a time or a scrubber. */
    export function state(id: string): VideoState;
    /**
     * The frame shown now, as bytes (4 a pixel, "rgba" unless said), with its time in seconds: to analyse it, or to
     * write it into a `pixels` to change it. Null before the first frame.
     */
    export function frame(id: string, options?: { format?: "rgba" | "bgra" }): { bytes: Uint8Array; width: number; height: number; time: number } | null;

    /** What a video or sound file is, read from its header without playing it. */
    export function probe(path: string): Promise<{ duration: number | null; width: number; height: number; hasVideo: boolean; hasAudio: boolean; video: string | null; audio: string | null; sampleRate: number; channels: number }>;
    /**
     * The frame of a file at `seconds`, exactly (the one shown at that time), decoded in the background: for an
     * export, a thumbnail, or the agent looking at a moment. Asked in order, frames decode on without seeking back.
     * `maxWidth`/`maxHeight` scale it down.
     */
    export function frameAt(path: string, seconds: number, options?: { maxWidth?: number; maxHeight?: number; format?: "rgba" | "bgra" }): Promise<{ bytes: Uint8Array; width: number; height: number; time: number }>;
    /** `count` frames spread evenly over the file, small (160×90 unless said): a strip for a timeline. */
    export function thumbnails(path: string, count: number, options?: { maxWidth?: number; maxHeight?: number; format?: "rgba" | "bgra" }): Promise<{ bytes: Uint8Array; width: number; height: number; time: number }[]>;
    /** The loudest moment of each of `buckets` equal parts of the file's sound (0 to 1): its waveform. */
    export function peaks(path: string, buckets?: number): Promise<{ peaks: number[]; duration: number | null }>;
    /**
     * The file's sound from `seconds` for `length` seconds, resampled to `sampleRate` (48000) on `channels` (2), as
     * interleaved floats: `new Float32Array(result.bytes.buffer)`. Silence where the file has none. What an export
     * mixes under a clip, with `addSound`.
     */
    export function samples(path: string, seconds: number, length: number, options?: { sampleRate?: number; channels?: 1 | 2 }): Promise<{ bytes: Uint8Array; sampleRate: number; channels: number }>;

    /**
     * Starts writing a video file (MP4, H.264 unless `codec: "hevc"`) at a full path; a name already taken becomes
     * "name 2.mp4". Give it frames in order with `addFrame` or `addPixels`, sound with `addSound`, then `finish`. The
     * file is written as frames come, so a long video does not fill memory. Width and height are even. Mac only for now.
     */
    export function encode(path: string, options: { width: number; height: number; fps?: number; codec?: "h264" | "hevc"; bitrate?: number; audio?: { sampleRate?: number; channels?: 1 | 2 } }): { id: string; path: string };
    /** One frame of the export at `seconds`: width × height × 4 bytes ("rgba" unless `format: "bgra"`). */
    export function addFrame(id: string, bytes: Uint8Array | Uint8ClampedArray, seconds: number, options?: { format?: "rgba" | "bgra" }): void;
    /** A picture made with `pixels` as the next frame, without its bytes crossing into the script: the fast way. */
    export function addPixels(id: string, pixels: string, seconds: number): void;
    /** Sound for the export from `seconds`: interleaved float samples from -1 to 1 (a Float32Array's buffer). */
    export function addSound(id: string, samples: Float32Array | ArrayBuffer | number[], seconds: number): void;
    /** Ends the file; resolves once it is written, with where it is and how many frames it has. */
    export function finish(id: string): Promise<{ path: string; frames: number }>;
    /** Stops an export and removes the half-written file. */
    export function cancel(id: string): void;

    /**
     * One frame for an editor, drawn from layers in order: a video's frame at an exact time, a picture file, an SVG
     * (titles, shapes, any vector drawing, text in the system's fonts) or a colour. Each sits in a box (x, y, width,
     * height in the frame's pixels; the whole frame when left out), fitted ("cover" crops, "contain" fits, "fill"
     * stretches), faded (`opacity` 0…1), turned (`rotate`, degrees) and clipped (`clip`, a wipe or a split screen).
     * A transition or an animation is the script giving other numbers for the next frame. The frame goes `into` a
     * picture (the preview), into an `export` at a time, or comes back as bytes; the size is the target's.
     */
    export function compose(
      layers: ComposeLayer[],
      options: { into?: string; export?: { id: string; at: number }; width?: number; height?: number; background?: string; format?: "rgba" | "bgra" },
    ): Promise<{ bytes: Uint8Array; width: number; height: number } | null>;
    export type ComposeLayer = ({ video: string; time: number } | { image: string } | { svg: string } | { fill: string }) & {
      x?: number; y?: number; width?: number; height?: number;
      fit?: "cover" | "contain" | "fill"; opacity?: number; rotate?: number;
      clip?: { x: number; y: number; width: number; height: number };
    };

    /** Closes a picture or a video: its memory is freed and a video stops. */
    export function close(id: string): void;
"#;

/// The largest side of a picture: 8192 is what every GPU's textures take.
const MAX_SIDE: u32 = 8192;
/// How many retired atlas images are kept before being dropped: the frame that drew the last may still be on screen.
const KEEP_RETIRED: usize = 2;

/// Something a script made, with the runtime of the copy of the app that made it (`None` when no script frame was
/// found, which is then never closed by itself).
struct Entry {
    owner: Option<Weak<ShellRuntime>>,
    kind: Kind,
    /// The atlas image last drawn, and those it replaced, dropped once they cannot be on screen any more.
    image: Option<Arc<RenderImage>>,
    retired: Vec<Arc<RenderImage>>,
}

enum Kind {
    Pixels(Picture),
    #[cfg(not(target_os = "ios"))]
    Video(video::Video),
}

struct Picture {
    width: u32,
    height: u32,
    /// BGRA, as GPUI's images hold it.
    bgra: Vec<u8>,
    /// Written since it was last turned into an atlas image.
    changed: bool,
}

thread_local! {
    static ENTRIES: RefCell<HashMap<String, Entry>> = RefCell::new(HashMap::new());
    static NEXT: std::cell::Cell<u64> = const { std::cell::Cell::new(1) };
    static SWEEPING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

pub fn export() {
    gpui_shell::export_module(module()).expect("`media` is not a reserved module name");
    gpui_shell::image_source::set(resolve);
}

pub fn module() -> HostModule {
    gpui_shell::image_source::set(resolve);
    let module = HostModule::new("media")
        .declarations(DECLARATIONS)
        .function("pixels", |arguments| {
            let width = side(arguments, 0)?;
            let height = side(arguments, 1)?;
            let id = add("pixels", Kind::Pixels(Picture { width, height, bgra: vec![0; (width * height * 4) as usize], changed: true }));
            Ok(HostValue::Object(vec![
                ("id".into(), HostValue::Str(id.clone())),
                ("src".into(), HostValue::Str(format!("pixels:{id}"))),
                ("width".into(), HostValue::from(width)),
                ("height".into(), HostValue::from(height)),
            ]))
        })
        .function("write", |arguments| {
            let id = arguments.string(0)?.to_owned();
            let bytes = arguments.value(1)?.as_bytes().ok_or_else(|| HostError::new("media.write takes the bytes as a Uint8Array"))?;
            let options = arguments.get(2);
            let bgra = is_bgra(options)?;
            with_picture(&id, |picture| {
                let rect = rect_of(options, picture.width, picture.height)?;
                let row = rect.width as usize * 4;
                if bytes.len() != row * rect.height as usize {
                    return Err(HostError::new(format!(
                        "media.write was given {} bytes for {}×{} pixels, which are {} (4 a pixel)",
                        bytes.len(),
                        rect.width,
                        rect.height,
                        row * rect.height as usize
                    )));
                }
                let stride = picture.width as usize * 4;
                for y in 0..rect.height as usize {
                    let at = (rect.y as usize + y) * stride + rect.x as usize * 4;
                    let to = &mut picture.bgra[at..at + row];
                    to.copy_from_slice(&bytes[y * row..(y + 1) * row]);
                    if !bgra {
                        swap_red_blue(to);
                    }
                }
                picture.changed = true;
                Ok(())
            })?;
            refresh();
            Ok(HostValue::Null)
        })
        .function("read", |arguments| {
            let id = arguments.string(0)?.to_owned();
            let options = arguments.get(1);
            let bgra = is_bgra(options)?;
            with_picture(&id, |picture| {
                let rect = rect_of(options, picture.width, picture.height)?;
                let row = rect.width as usize * 4;
                let stride = picture.width as usize * 4;
                let mut out = Vec::with_capacity(row * rect.height as usize);
                for y in 0..rect.height as usize {
                    let at = (rect.y as usize + y) * stride + rect.x as usize * 4;
                    out.extend_from_slice(&picture.bgra[at..at + row]);
                }
                if !bgra {
                    swap_red_blue(&mut out);
                }
                Ok(HostValue::Bytes(out))
            })
        })
        .function("close", |arguments| {
            let id = arguments.string(0)?;
            if let Some(entry) = ENTRIES.with_borrow_mut(|entries| entries.remove(id)) {
                release(entry);
            }
            Ok(HostValue::Null)
        });
    #[cfg(not(target_os = "ios"))]
    let module = compose::functions(encode::functions(reader::functions(video::functions(module))));
    // A phone registers the same names as a desktop, each refusing: the module's declarations are one list, and a name
    // declared but not registered stopped the iPhone app at launch (2026-12-01, found while trying the watch relay).
    #[cfg(target_os = "ios")]
    let module = PHONE_LESS.iter().fold(module, |module, name| module.function(*name, |_| Err(HostError::new("video does not play on a phone yet"))));
    module
}

/// What a desktop's video, reader, encoder and compositor register, which a phone does not have yet.
#[cfg(target_os = "ios")]
const PHONE_LESS: [&str; 21] = [
    "open", "play", "pause", "seek", "speed", "volume", "fit", "state", "frame", "probe", "frameAt", "thumbnails", "peaks", "samples",
    "encode", "addFrame", "addPixels", "addSound", "finish", "cancel", "compose",
];

/// A side of a new picture, from 1 to `MAX_SIDE`.
fn side(arguments: &HostArguments, index: usize) -> Result<u32, HostError> {
    let value = arguments.number(index)?;
    if !(value >= 1. && value <= MAX_SIDE as f64) || value.fract() != 0. {
        return Err(HostError::new(format!("a picture's width and height are whole numbers from 1 to {MAX_SIDE}, not {value}")));
    }
    Ok(value as u32)
}

fn is_bgra(options: Option<&HostValue>) -> Result<bool, HostError> {
    match options.and_then(|options| options.get("format")).and_then(HostValue::as_str) {
        None | Some("rgba") => Ok(false),
        Some("bgra") => Ok(true),
        Some(other) => Err(HostError::new(format!("the format is \"rgba\" or \"bgra\", not \"{other}\""))),
    }
}

struct Rect {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

/// `options.rect`, which must lie inside the picture, or the whole picture.
fn rect_of(options: Option<&HostValue>, width: u32, height: u32) -> Result<Rect, HostError> {
    let Some(rect) = options.and_then(|options| options.get("rect")).filter(|rect| !rect.is_null()) else {
        return Ok(Rect { x: 0, y: 0, width, height });
    };
    let field = |name: &str| -> Result<u32, HostError> {
        let value = rect.get(name).and_then(HostValue::as_number).ok_or_else(|| HostError::new(format!("rect.{name} is missing")))?;
        if value < 0. || value.fract() != 0. || value > MAX_SIDE as f64 {
            return Err(HostError::new(format!("rect.{name} must be a whole number of pixels, not {value}")));
        }
        Ok(value as u32)
    };
    let rect = Rect { x: field("x")?, y: field("y")?, width: field("width")?, height: field("height")? };
    if rect.width == 0 || rect.height == 0 || rect.x + rect.width > width || rect.y + rect.height > height {
        return Err(HostError::new(format!(
            "the rect {}×{} at {},{} is not inside the {width}×{height} picture",
            rect.width, rect.height, rect.x, rect.y
        )));
    }
    Ok(rect)
}

fn swap_red_blue(bytes: &mut [u8]) {
    for pixel in bytes.chunks_exact_mut(4) {
        pixel.swap(0, 2);
    }
}

/// A picture's BGRA bytes, copied, for the encoder.
#[cfg(not(target_os = "ios"))]
fn picture_bytes(id: &str) -> Result<Vec<u8>, String> {
    with_picture(id, |picture| Ok(picture.bgra.clone())).map_err(|error| error.message().to_owned())
}

fn with_picture<R>(id: &str, work: impl FnOnce(&mut Picture) -> Result<R, HostError>) -> Result<R, HostError> {
    ENTRIES.with_borrow_mut(|entries| match entries.get_mut(id).map(|entry| &mut entry.kind) {
        Some(Kind::Pixels(picture)) => work(picture),
        _ => Err(HostError::new(format!("there is no picture \"{id}\" (closed, or made by an earlier copy of the app)"))),
    })
}

/// Keeps something a script made, tied to that script's copy of the app, and answers its id.
fn add(prefix: &str, kind: Kind) -> String {
    let n = NEXT.with(|next| {
        let n = next.get();
        next.set(n + 1);
        n
    });
    let id = format!("{prefix}-{n}");
    let owner = gpui_shell::current_runtime().map(|runtime| std::rc::Rc::downgrade(&runtime));
    ENTRIES.with_borrow_mut(|entries| entries.insert(id.clone(), Entry { owner, kind, image: None, retired: Vec::new() }));
    sweep_later();
    id
}

/// Asks the window to draw again, for a picture that was written: GPUI keeps the last frame of a view that was not
/// told anything changed, and a write is no change to the script's description.
fn refresh() {
    gpui_shell::with_current_app(|cx| cx.refresh_windows());
}

/// Lets go of an entry's atlas images (and so, for a video, of its player, which stops it).
fn release(entry: Entry) {
    let images: Vec<_> = entry.image.into_iter().chain(entry.retired).collect();
    if images.is_empty() {
        return;
    }
    let dropped = gpui_shell::with_current_app(|cx| {
        for image in &images {
            cx.drop_image(image.clone(), None);
        }
    });
    if dropped.is_none() {
        tracing::debug!(target: "spaces::media", "an image was closed outside a script; its atlas space goes with the window");
    }
}

/// Every two seconds while anything is open, closes what belongs to a copy of the app that is gone.
fn sweep_later() {
    if SWEEPING.get() {
        return;
    }
    let started = gpui_shell::with_current_app(|cx| {
        cx.spawn(async |cx| {
            loop {
                cx.background_executor().timer(std::time::Duration::from_secs(2)).await;
                let gone: Vec<Entry> = ENTRIES.with_borrow_mut(|entries| {
                    let ids: Vec<String> = entries
                        .iter()
                        .filter(|(_, entry)| entry.owner.as_ref().is_some_and(|owner| owner.strong_count() == 0))
                        .map(|(id, _)| id.clone())
                        .collect();
                    ids.iter().filter_map(|id| entries.remove(id)).collect()
                });
                let images: Vec<Arc<RenderImage>> = gone.into_iter().flat_map(|entry| entry.image.into_iter().chain(entry.retired)).collect();
                if !images.is_empty() {
                    let _ = cx.update(|cx| {
                        for image in images {
                            cx.drop_image(image, None);
                        }
                    });
                }
                if ENTRIES.with_borrow(HashMap::is_empty) {
                    SWEEPING.set(false);
                    return;
                }
            }
        })
        .detach();
    });
    SWEEPING.set(started.is_some());
}

/// What `image()` draws for `pixels:<id>` and `video:<id>`; any other path is a file, as before.
fn resolve(path: &str, window: &mut Window, cx: &mut App) -> Option<ImageSource> {
    let id = path.strip_prefix("pixels:").or_else(|| path.strip_prefix("video:"))?;
    let (image, retired, again) = ENTRIES.with_borrow_mut(|entries| {
        let Some(entry) = entries.get_mut(id) else {
            return (None, Vec::new(), false);
        };
        let (fresh, again) = match &mut entry.kind {
            Kind::Pixels(picture) => {
                let fresh = picture.changed.then(|| {
                    picture.changed = false;
                    render_image(picture.width, picture.height, &picture.bgra)
                });
                (fresh.flatten(), false)
            }
            #[cfg(not(target_os = "ios"))]
            Kind::Video(video) => video.next_image(),
        };
        if let Some(fresh) = fresh
            && let Some(old) = entry.image.replace(fresh)
        {
            entry.retired.push(old);
        }
        let excess = entry.retired.len().saturating_sub(KEEP_RETIRED);
        let retired: Vec<_> = entry.retired.drain(..excess).collect();
        (entry.image.clone(), retired, again)
    });
    for old in retired {
        cx.drop_image(old, Some(window));
    }
    if again {
        window.request_animation_frame();
    }
    // Nothing to draw yet (a video still opening): an empty image, so the element keeps its place.
    Some(ImageSource::Render(image.or_else(|| render_image(1, 1, &[0, 0, 0, 0]))?))
}

/// An atlas image of `width`×`height` BGRA bytes.
fn render_image(width: u32, height: u32, bgra: &[u8]) -> Option<Arc<RenderImage>> {
    let buffer = image::RgbaImage::from_raw(width, height, bgra.to_vec())?;
    Some(Arc::new(RenderImage::new([image::Frame::new(buffer)])))
}

#[cfg(not(target_os = "ios"))]
mod video {
    //! Players, opened on a thread of their own and driven from the window.

    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use alhazen_core::{FrameFormat, Player, PlayerConfig, PlayerState, Source, VideoFrame};
    use gpui_kit::RenderImage;
    use gpui_shell::{HostError, HostModule, HostValue};

    use super::{ENTRIES, Kind, add, render_image, swap_red_blue};

    /// How long after a change (opened, sought, played) frames are looked for while the video is not playing: a frame
    /// decoded after a seek while paused is shown without anything else asking the window to draw.
    const SETTLE: Duration = Duration::from_secs(2);

    pub(super) struct Video {
        /// Filled by the thread that opens it.
        opening: Arc<Mutex<Option<Result<Player, String>>>>,
        player: Option<Player>,
        error: Option<String>,
        /// What was asked before it had opened, applied once it has.
        wanted: Wanted,
        /// The decoded frame last turned into an atlas image, to tell a new one.
        shown: Option<Arc<[u8]>>,
        /// Until when frames are looked for while it does not play.
        settle: Instant,
    }

    #[derive(Default)]
    struct Wanted {
        playing: Option<bool>,
        seek: Option<Duration>,
        speed: Option<f64>,
        volume: Option<f32>,
        muted: Option<bool>,
        fit: Option<Option<(u32, u32)>>,
    }

    impl Video {
        /// The player, once it has opened; on that call what was asked meanwhile is applied.
        fn player(&mut self) -> Option<&Player> {
            if self.player.is_none() && self.error.is_none() {
                match self.opening.lock().ok()?.take()? {
                    Ok(player) => {
                        let wanted = std::mem::take(&mut self.wanted);
                        if let Some(at) = wanted.seek {
                            player.seek(at);
                        }
                        if let Some(speed) = wanted.speed {
                            player.set_speed(speed);
                        }
                        if let Some(volume) = wanted.volume {
                            player.set_volume(volume);
                        }
                        if let Some(muted) = wanted.muted {
                            player.set_muted(muted);
                        }
                        if let Some(fit) = wanted.fit {
                            player.set_max_output_size(fit);
                        }
                        match wanted.playing {
                            Some(true) => player.play(),
                            Some(false) => player.pause(),
                            None => {}
                        }
                        self.settle = Instant::now() + SETTLE;
                        self.player = Some(player);
                    }
                    Err(error) => self.error = Some(error),
                }
            }
            self.player.as_ref()
        }

        /// A new atlas image when a new frame is due, and whether to look again on the next frame.
        pub(super) fn next_image(&mut self) -> (Option<Arc<RenderImage>>, bool) {
            let settling = Instant::now() < self.settle;
            let Some(player) = self.player() else {
                return (None, self.error.is_none());
            };
            let playing = matches!(player.state(), PlayerState::Playing | PlayerState::Buffering | PlayerState::Loading);
            let Some((width, height, bgra)) = player.current_frame().and_then(bgra_of) else {
                return (None, playing || settling);
            };
            if self.shown.as_ref().is_some_and(|shown| Arc::ptr_eq(shown, &bgra)) {
                return (None, playing || settling);
            }
            let image = render_image(width, height, &bgra);
            self.shown = Some(bgra);
            (image, playing || settling)
        }

        fn changed(&mut self) {
            self.settle = Instant::now() + SETTLE;
        }
    }

    /// A frame's size and BGRA bytes, converting one that came another way.
    fn bgra_of(frame: VideoFrame) -> Option<(u32, u32, Arc<[u8]>)> {
        match frame {
            VideoFrame::Bgra { width, height, bgra, .. } => Some((width, height, bgra)),
            VideoFrame::Yuv(frame) => {
                let mut bgra = Vec::new();
                alhazen_core::convert::frame_to_bgra(&frame, &mut bgra).ok()?;
                Some((frame.width, frame.height, Arc::from(bgra)))
            }
            #[cfg(target_os = "macos")]
            VideoFrame::Native(frame) => {
                let mut bgra = Vec::new();
                frame.to_yuv().and_then(|yuv| alhazen_core::convert::frame_to_bgra(&yuv, &mut bgra)).ok()?;
                Some((frame.width, frame.height, Arc::from(bgra)))
            }
        }
    }

    fn with_video<R>(id: &str, work: impl FnOnce(&mut Video) -> Result<R, HostError>) -> Result<R, HostError> {
        let result = ENTRIES.with_borrow_mut(|entries| match entries.get_mut(id).map(|entry| &mut entry.kind) {
            Some(Kind::Video(video)) => work(video),
            _ => Err(HostError::new(format!("there is no video \"{id}\" (closed, or opened by an earlier copy of the app)"))),
        });
        // A change while paused (a seek) is drawn once its frame is decoded: the window is asked to look again.
        super::refresh();
        result
    }

    fn number(options: Option<&HostValue>, name: &str) -> Option<f64> {
        options.and_then(|options| options.get(name)).and_then(HostValue::as_number).filter(|value| value.is_finite())
    }

    fn fit_of(width: Option<f64>, height: Option<f64>) -> Option<(u32, u32)> {
        match (width, height) {
            (None, None) => None,
            (width, height) => Some((width.map_or(u32::MAX, |w| w.max(1.) as u32), height.map_or(u32::MAX, |h| h.max(1.) as u32))),
        }
    }

    pub(super) fn functions(module: HostModule) -> HostModule {
        module
            .function("open", |arguments| {
                let path = arguments.string(0)?;
                let options = arguments.get(1);
                let path = std::path::PathBuf::from(path);
                if !path.is_absolute() {
                    return Err(HostError::new("media.open takes a file's full path, such as an upload's `path`"));
                }
                if !path.is_file() {
                    return Err(HostError::new(format!("there is no file at {}", path.display())));
                }
                let autoplay = options.and_then(|options| options.get("autoplay")).and_then(HostValue::as_bool).unwrap_or(false);
                let wanted = Wanted {
                    playing: Some(autoplay),
                    seek: None,
                    speed: number(options, "speed"),
                    volume: number(options, "volume").map(|volume| volume.clamp(0., 1.) as f32),
                    muted: options.and_then(|options| options.get("muted")).and_then(HostValue::as_bool),
                    fit: Some(fit_of(number(options, "maxWidth"), number(options, "maxHeight"))).filter(Option::is_some),
                };
                let opening: Arc<Mutex<Option<Result<Player, String>>>> = Arc::default();
                let filling = opening.clone();
                std::thread::Builder::new()
                    .name("media-open".into())
                    .spawn(move || {
                        let config = PlayerConfig { autoplay: false, frame_formats: vec![FrameFormat::Bgra], ..PlayerConfig::default() };
                        let opened = Source::parse(&path.to_string_lossy())
                            .and_then(|source| Player::open(source, config))
                            .map_err(|error| error.to_string());
                        if let Ok(mut slot) = filling.lock() {
                            *slot = Some(opened);
                        }
                    })
                    .map_err(|error| HostError::new(format!("the video could not be opened: {error}")))?;
                let video = Video { opening, player: None, error: None, wanted, shown: None, settle: Instant::now() + SETTLE };
                let id = add("video", Kind::Video(video));
                super::refresh();
                Ok(HostValue::Object(vec![("id".into(), HostValue::Str(id.clone())), ("src".into(), HostValue::Str(format!("video:{id}")))]))
            })
            .function("play", |arguments| {
                with_video(arguments.string(0)?, |video| {
                    video.changed();
                    match video.player() {
                        Some(player) => player.play(),
                        None => video.wanted.playing = Some(true),
                    }
                    Ok(HostValue::Null)
                })
            })
            .function("pause", |arguments| {
                with_video(arguments.string(0)?, |video| {
                    video.changed();
                    match video.player() {
                        Some(player) => player.pause(),
                        None => video.wanted.playing = Some(false),
                    }
                    Ok(HostValue::Null)
                })
            })
            .function("seek", |arguments| {
                let seconds = arguments.number(1)?;
                if !seconds.is_finite() {
                    return Err(HostError::new("media.seek takes a number of seconds"));
                }
                let at = Duration::from_secs_f64(seconds.max(0.));
                with_video(arguments.string(0)?, |video| {
                    video.changed();
                    match video.player() {
                        Some(player) => player.seek(at),
                        None => video.wanted.seek = Some(at),
                    }
                    Ok(HostValue::Null)
                })
            })
            .function("speed", |arguments| {
                let speed = arguments.number(1)?;
                with_video(arguments.string(0)?, |video| {
                    match video.player() {
                        Some(player) => player.set_speed(speed),
                        None => video.wanted.speed = Some(speed),
                    }
                    Ok(HostValue::Null)
                })
            })
            .function("volume", |arguments| {
                let volume = arguments.number(1)?.clamp(0., 1.) as f32;
                let muted = arguments.get(2).and_then(HostValue::as_bool);
                with_video(arguments.string(0)?, |video| {
                    match video.player() {
                        Some(player) => {
                            player.set_volume(volume);
                            if let Some(muted) = muted {
                                player.set_muted(muted);
                            }
                        }
                        None => {
                            video.wanted.volume = Some(volume);
                            video.wanted.muted = muted.or(video.wanted.muted);
                        }
                    }
                    Ok(HostValue::Null)
                })
            })
            .function("fit", |arguments| {
                let width = arguments.get(1).and_then(HostValue::as_number);
                let height = arguments.get(2).and_then(HostValue::as_number);
                let fit = fit_of(width, height);
                with_video(arguments.string(0)?, |video| {
                    video.changed();
                    match video.player() {
                        Some(player) => player.set_max_output_size(fit),
                        None => video.wanted.fit = Some(fit),
                    }
                    Ok(HostValue::Null)
                })
            })
            .function("state", |arguments| {
                let id = arguments.string(0)?;
                ENTRIES.with_borrow_mut(|entries| {
                    let Some(Kind::Video(video)) = entries.get_mut(id).map(|entry| &mut entry.kind) else {
                        return Err(HostError::new(format!("there is no video \"{id}\" (closed, or opened by an earlier copy of the app)")));
                    };
                    let mut fields: Vec<(String, HostValue)> = Vec::new();
                    let error = video.error.clone();
                    match video.player() {
                        None => {
                            let state = if error.is_some() { "error" } else { "loading" };
                            fields.push(("state".into(), state.into()));
                            fields.push(("error".into(), error.into()));
                            fields.push(("position".into(), 0.into()));
                            fields.push(("duration".into(), HostValue::Null));
                            fields.push(("width".into(), 0.into()));
                            fields.push(("height".into(), 0.into()));
                            fields.push(("speed".into(), video.wanted.speed.unwrap_or(1.).into()));
                            fields.push(("volume".into(), video.wanted.volume.unwrap_or(1.).into()));
                            fields.push(("muted".into(), video.wanted.muted.unwrap_or(false).into()));
                            fields.push(("hasAudio".into(), false.into()));
                            fields.push(("decoder".into(), HostValue::Null));
                            fields.push(("dropped".into(), 0.into()));
                        }
                        Some(player) => {
                            let (state, error) = match player.state() {
                                PlayerState::Loading => ("loading", None),
                                PlayerState::Buffering => ("buffering", None),
                                PlayerState::Playing => ("playing", None),
                                PlayerState::Paused => ("paused", None),
                                PlayerState::Ended => ("ended", None),
                                PlayerState::Error(error) => ("error", Some(error.to_string())),
                            };
                            let (width, height) = player.video_size().unwrap_or((0, 0));
                            let stats = player.stats();
                            fields.push(("state".into(), state.into()));
                            fields.push(("error".into(), error.into()));
                            fields.push(("position".into(), player.position().as_secs_f64().into()));
                            fields.push(("duration".into(), player.duration().map(|at| at.as_secs_f64()).into()));
                            fields.push(("width".into(), width.into()));
                            fields.push(("height".into(), height.into()));
                            fields.push(("speed".into(), player.speed().into()));
                            fields.push(("volume".into(), player.volume().into()));
                            fields.push(("muted".into(), player.is_muted().into()));
                            fields.push(("hasAudio".into(), player.has_audio().into()));
                            fields.push(("decoder".into(), stats.video_backend.into()));
                            fields.push(("dropped".into(), stats.frames_dropped.into()));
                        }
                    }
                    Ok(HostValue::Object(fields))
                })
            })
            .function("frame", |arguments| {
                let id = arguments.string(0)?.to_owned();
                let bgra_wanted = super::is_bgra(arguments.get(1))?;
                ENTRIES.with_borrow_mut(|entries| {
                    let Some(Kind::Video(video)) = entries.get_mut(&id).map(|entry| &mut entry.kind) else {
                        return Err(HostError::new(format!("there is no video \"{id}\" (closed, or opened by an earlier copy of the app)")));
                    };
                    let Some(frame) = video.player().and_then(Player::current_frame) else {
                        return Ok(HostValue::Null);
                    };
                    let time = frame.pts().as_secs_f64();
                    let Some((width, height, bgra)) = bgra_of(frame) else {
                        return Ok(HostValue::Null);
                    };
                    let mut bytes = bgra.to_vec();
                    if !bgra_wanted {
                        swap_red_blue(&mut bytes);
                    }
                    Ok(HostValue::Object(vec![
                        ("bytes".into(), HostValue::Bytes(bytes)),
                        ("width".into(), width.into()),
                        ("height".into(), height.into()),
                        ("time".into(), time.into()),
                    ]))
                })
            })
    }
}
