//! One frame drawn from layers, for an editor: frames of videos at exact times, pictures, SVG (titles, shapes, any
//! vector drawing) and colour, each placed, scaled, turned, faded and clipped, painted in order on the CPU.
//!
//! It is a building block, not a timeline: a script says what the frame holds at one moment, and a transition, an
//! animation or a title that moves is the script giving other values for the next moment. The same frame goes to a
//! picture the preview draws (`into`) or straight to an export (`export`), so what is seen is what is written.

use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use gpui_shell::{HostError, HostModule, HostValue};
use resvg::tiny_skia::{self, FillRule, FilterQuality, IntSize, Mask, Paint, PathBuilder, Pixmap, PixmapPaint, Rect, Transform};
use resvg::usvg;

/// The system's fonts, loaded once: the first title takes about a tenth of a second, the rest nothing.
static FONTS: LazyLock<Arc<usvg::fontdb::Database>> = LazyLock::new(|| {
    let mut fonts = usvg::fontdb::Database::new();
    fonts.load_system_fonts();
    Arc::new(fonts)
});

/// Drawings and pictures already read, by their text or path: a title is the same SVG frame after frame.
static SVGS: LazyLock<Mutex<Vec<(String, Arc<usvg::Tree>)>>> = LazyLock::new(Mutex::default);
static PICTURES: LazyLock<Mutex<HashMap<String, Arc<Pixmap>>>> = LazyLock::new(Mutex::default);
const KEEP_SVGS: usize = 64;
const KEEP_PICTURES: usize = 32;

#[derive(Clone, Debug)]
enum Source {
    Video { path: String, time: Duration },
    Image { path: String },
    Svg { text: String },
    Fill { colour: tiny_skia::Color },
}

#[derive(Clone, Debug)]
struct Layer {
    source: Source,
    /// Where its box is in the frame, in the frame's pixels; the whole frame when not said.
    x: f32,
    y: f32,
    width: Option<f32>,
    height: Option<f32>,
    /// "cover" fills the box and crops, "contain" fits inside it, "fill" stretches.
    fit: Fit,
    opacity: f32,
    /// Degrees, clockwise, about the box's centre.
    rotate: f32,
    /// Only this part of the frame is painted: a wipe, a split screen.
    clip: Option<(f32, f32, f32, f32)>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Fit {
    Cover,
    Contain,
    Fill,
}

/// Draws the layers into a frame `width`×`height`, RGBA, opaque: what is under nothing is `background`.
pub fn compose(layers: &[Layer], width: u32, height: u32, background: tiny_skia::Color) -> Result<Vec<u8>, String> {
    let mut frame = Pixmap::new(width, height).ok_or("a frame must be at least 1×1")?;
    frame.fill(background);
    for (index, layer) in layers.iter().enumerate() {
        paint(&mut frame, layer).map_err(|error| format!("layer {index}: {error}"))?;
    }
    // Composed over an opaque background, so premultiplied and straight are the same bytes.
    Ok(frame.take())
}

fn paint(frame: &mut Pixmap, layer: &Layer) -> Result<(), String> {
    if layer.opacity <= 0. {
        return Ok(());
    }
    let (fw, fh) = (frame.width() as f32, frame.height() as f32);
    let box_w = layer.width.unwrap_or(fw).max(1.);
    let box_h = layer.height.unwrap_or(fh).max(1.);
    let mask = match layer.clip {
        Some((x, y, w, h)) => {
            let Some(rect) = Rect::from_xywh(x, y, w.max(0.), h.max(0.)) else { return Ok(()) };
            let mut mask = Mask::new(frame.width(), frame.height()).ok_or("no mask")?;
            mask.fill_path(&PathBuilder::from_rect(rect), FillRule::Winding, true, Transform::identity());
            Some(mask)
        }
        None => None,
    };
    // Turned about the box's centre, after it is placed.
    let place = Transform::from_translate(layer.x, layer.y).post_rotate_at(layer.rotate, layer.x + box_w / 2., layer.y + box_h / 2.);
    let source: Arc<Pixmap>;
    let pixmap: &Pixmap = match &layer.source {
        Source::Fill { colour } => {
            let mut paint = Paint::default();
            let mut colour = *colour;
            colour.apply_opacity(layer.opacity);
            paint.set_color(colour);
            paint.anti_alias = true;
            let rect = Rect::from_xywh(0., 0., box_w, box_h).ok_or("a box of no size")?;
            frame.fill_rect(rect, &paint, place, mask.as_ref());
            return Ok(());
        }
        Source::Svg { text } => {
            // A drawing is rendered at the size of its box, so text and lines stay sharp at any scale.
            let tree = svg(text)?;
            let size = tree.size();
            let (sx, sy) = scale(layer.fit, size.width(), size.height(), box_w, box_h);
            let (w, h) = ((size.width() * sx).ceil() as u32, (size.height() * sy).ceil() as u32);
            let mut drawn = Pixmap::new(w.max(1), h.max(1)).ok_or("a drawing too large")?;
            resvg::render(&tree, Transform::from_scale(sx, sy), &mut drawn.as_mut());
            let (dx, dy) = ((box_w - w as f32) / 2., (box_h - h as f32) / 2.);
            let paint = PixmapPaint { opacity: layer.opacity, quality: FilterQuality::Nearest, ..PixmapPaint::default() };
            frame.draw_pixmap(0, 0, drawn.as_ref(), &paint, place.pre_translate(dx, dy), mask.as_ref());
            return Ok(());
        }
        Source::Image { path } => {
            source = picture(path)?;
            &source
        }
        Source::Video { path, time } => {
            // Decoded no larger than its box needs: a picture-in-picture costs a fraction of a full frame.
            let fit = match layer.fit {
                Fit::Contain | Fit::Fill => Some((box_w.ceil() as u32, box_h.ceil() as u32)),
                Fit::Cover => None,
            };
            let frame = super::reader::frame(path, *time, fit, false)?;
            source = Arc::new(Pixmap::from_vec(frame.bytes, IntSize::from_wh(frame.width, frame.height).ok_or("an empty frame")?).ok_or("a frame of the wrong size")?);
            &source
        }
    };
    let (iw, ih) = (pixmap.width() as f32, pixmap.height() as f32);
    let (sx, sy) = scale(layer.fit, iw, ih, box_w, box_h);
    let (dx, dy) = ((box_w - iw * sx) / 2., (box_h - ih * sy) / 2.);
    // "cover" crops to the box: what falls outside it is masked away with the clip.
    let mask = if layer.fit == Fit::Cover && (iw * sx > box_w + 0.5 || ih * sy > box_h + 0.5) {
        let mut cropped = Mask::new(frame.width(), frame.height()).ok_or("no mask")?;
        let rect = Rect::from_xywh(0., 0., box_w, box_h).ok_or("a box of no size")?;
        cropped.fill_path(&PathBuilder::from_rect(rect), FillRule::Winding, true, place);
        if let Some(clip) = &mask {
            for (a, b) in cropped.data_mut().iter_mut().zip(clip.data()) {
                *a = ((*a as u16 * *b as u16) / 255) as u8;
            }
        }
        Some(cropped)
    } else {
        mask
    };
    let quality = if (sx - 1.).abs() < 0.001 && (sy - 1.).abs() < 0.001 && layer.rotate == 0. { FilterQuality::Nearest } else { FilterQuality::Bilinear };
    let paint = PixmapPaint { opacity: layer.opacity, quality, ..PixmapPaint::default() };
    frame.draw_pixmap(0, 0, pixmap.as_ref(), &paint, place.pre_translate(dx, dy).pre_scale(sx, sy), mask.as_ref());
    Ok(())
}

/// How much a source `w`×`h` is scaled to sit in a box `bw`×`bh`.
fn scale(fit: Fit, w: f32, h: f32, bw: f32, bh: f32) -> (f32, f32) {
    let (x, y) = (bw / w.max(1.), bh / h.max(1.));
    match fit {
        Fit::Fill => (x, y),
        Fit::Contain => (x.min(y), x.min(y)),
        Fit::Cover => (x.max(y), x.max(y)),
    }
}

fn svg(text: &str) -> Result<Arc<usvg::Tree>, String> {
    let mut kept = SVGS.lock().map_err(|_| "the drawings are broken")?;
    if let Some(index) = kept.iter().position(|(one, _)| one == text) {
        let found = kept.remove(index);
        let tree = found.1.clone();
        kept.push(found);
        return Ok(tree);
    }
    let options = usvg::Options { fontdb: FONTS.clone(), ..usvg::Options::default() };
    let tree = Arc::new(usvg::Tree::from_str(text, &options).map_err(|error| format!("the SVG could not be read: {error}"))?);
    kept.push((text.to_owned(), tree.clone()));
    if kept.len() > KEEP_SVGS {
        kept.remove(0);
    }
    Ok(tree)
}

fn picture(path: &str) -> Result<Arc<Pixmap>, String> {
    if let Some(found) = PICTURES.lock().map_err(|_| "the pictures are broken")?.get(path) {
        return Ok(found.clone());
    }
    let read = image::open(path).map_err(|error| format!("{path} could not be read as a picture: {error}"))?.into_rgba8();
    let (w, h) = read.dimensions();
    let mut bytes = read.into_raw();
    // tiny-skia draws premultiplied colour.
    for pixel in bytes.chunks_exact_mut(4) {
        let a = pixel[3] as u16;
        for channel in &mut pixel[..3] {
            *channel = ((*channel as u16 * a) / 255) as u8;
        }
    }
    let pixmap = Arc::new(Pixmap::from_vec(bytes, IntSize::from_wh(w, h).ok_or("an empty picture")?).ok_or("a picture of the wrong size")?);
    let mut kept = PICTURES.lock().map_err(|_| "the pictures are broken")?;
    if kept.len() >= KEEP_PICTURES {
        kept.clear();
    }
    kept.insert(path.to_owned(), pixmap.clone());
    Ok(pixmap)
}

/// "#rrggbb", "#rrggbbaa" or "#rgb".
fn colour(text: &str) -> Result<tiny_skia::Color, HostError> {
    let hex = text.strip_prefix('#').unwrap_or(text);
    let digit = |i: usize, n: usize| u8::from_str_radix(&hex[i..i + n], 16);
    let parsed = match hex.len() {
        3 => (|| Ok::<_, std::num::ParseIntError>([digit(0, 1)? * 17, digit(1, 1)? * 17, digit(2, 1)? * 17, 255]))(),
        6 => (|| Ok([digit(0, 2)?, digit(2, 2)?, digit(4, 2)?, 255]))(),
        8 => (|| Ok([digit(0, 2)?, digit(2, 2)?, digit(4, 2)?, digit(6, 2)?]))(),
        _ => return Err(HostError::new(format!("a colour is \"#rrggbb\" or \"#rrggbbaa\", not \"{text}\""))),
    };
    let [r, g, b, a] = parsed.map_err(|_| HostError::new(format!("a colour is \"#rrggbb\" or \"#rrggbbaa\", not \"{text}\"")))?;
    Ok(tiny_skia::Color::from_rgba8(r, g, b, a))
}

fn layer_of(value: &HostValue) -> Result<Layer, HostError> {
    let number = |name: &str| value.get(name).and_then(HostValue::as_number).filter(|n| n.is_finite()).map(|n| n as f32);
    let text = |name: &str| value.get(name).and_then(HostValue::as_str);
    let source = if let Some(path) = text("video") {
        let time = number("time").unwrap_or(0.).max(0.);
        Source::Video { path: super::reader::file(path)?, time: Duration::from_secs_f32(time) }
    } else if let Some(path) = text("image") {
        Source::Image { path: super::reader::file(path)? }
    } else if let Some(svg) = text("svg") {
        Source::Svg { text: svg.to_owned() }
    } else if let Some(fill) = text("fill") {
        Source::Fill { colour: colour(fill)? }
    } else {
        return Err(HostError::new("a layer is one of { video, time }, { image }, { svg } or { fill }, with x, y, width, height, fit, opacity, rotate and clip"));
    };
    let fit = match text("fit") {
        None => if matches!(source, Source::Svg { .. }) { Fit::Contain } else { Fit::Cover },
        Some("cover") => Fit::Cover,
        Some("contain") => Fit::Contain,
        Some("fill") => Fit::Fill,
        Some(other) => return Err(HostError::new(format!("fit is \"cover\", \"contain\" or \"fill\", not \"{other}\""))),
    };
    let clip = match value.get("clip") {
        None | Some(HostValue::Null) => None,
        Some(clip) => {
            let side = |name: &str| clip.get(name).and_then(HostValue::as_number).map(|n| n as f32);
            match (side("x"), side("y"), side("width"), side("height")) {
                (Some(x), Some(y), Some(w), Some(h)) => Some((x, y, w, h)),
                _ => return Err(HostError::new("clip is { x, y, width, height } in the frame's pixels")),
            }
        }
    };
    Ok(Layer {
        source,
        x: number("x").unwrap_or(0.),
        y: number("y").unwrap_or(0.),
        width: number("width"),
        height: number("height"),
        fit,
        opacity: number("opacity").unwrap_or(1.).clamp(0., 1.),
        rotate: number("rotate").unwrap_or(0.),
        clip,
    })
}

/// Where a composed frame goes: back to the script, into a picture, or into an export.
enum Target {
    Bytes,
    Pixels(String),
    Export { id: String, at: Duration },
}

pub(super) fn functions(module: HostModule) -> HostModule {
    module.async_function("compose", |arguments| {
        let layers = arguments.value(0)?.as_array().ok_or_else(|| HostError::new("media.compose takes a list of layers"))?;
        let layers = layers.iter().map(layer_of).collect::<Result<Vec<_>, _>>()?;
        let options = arguments.get(1);
        let number = |name: &str| options.and_then(|o| o.get(name)).and_then(HostValue::as_number);
        let text = |name: &str| options.and_then(|o| o.get(name)).and_then(HostValue::as_str);
        let background = match text("background") {
            Some(fill) => colour(fill)?,
            None => tiny_skia::Color::BLACK,
        };
        let bgra = super::is_bgra(options)?;
        // The size is the target's when it has one.
        let (target, width, height) = if let Some(id) = text("into") {
            let (w, h) = super::with_picture(id, |picture| Ok((picture.width, picture.height)))?;
            (Target::Pixels(id.to_owned()), w, h)
        } else if let Some(export) = options.and_then(|o| o.get("export")) {
            let id = export.get("id").and_then(HostValue::as_str).ok_or_else(|| HostError::new("export is { id, at }: the export's id and the frame's time"))?;
            let at = export.get("at").and_then(HostValue::as_number).filter(|n| n.is_finite() && *n >= 0.).ok_or_else(|| HostError::new("export is { id, at }: the frame's time in seconds"))?;
            let (w, h) = super::encode::size_of(id)?;
            (Target::Export { id: id.to_owned(), at: Duration::from_secs_f64(at) }, w, h)
        } else {
            let (w, h) = (number("width"), number("height"));
            let (Some(w), Some(h)) = (w, h) else {
                return Err(HostError::new("media.compose needs { width, height }, or `into` a picture, or `export: { id, at }`"));
            };
            (Target::Bytes, w as u32, h as u32)
        };
        if width == 0 || height == 0 || width > super::MAX_SIDE || height > super::MAX_SIDE {
            return Err(HostError::new(format!("a frame is 1 to {} pixels a side", super::MAX_SIDE)));
        }
        // Drawn on a thread of its own; a picture or an export is then written on the window's thread, where they live.
        let (send, receive) = async_channel::bounded(1);
        let (done, answer) = async_channel::bounded::<Result<HostValue, String>>(1);
        std::thread::Builder::new()
            .name("media-compose".into())
            .spawn(move || {
                let _ = send.send_blocking(compose(&layers, width, height, background));
            })
            .map_err(|error| HostError::new(format!("the frame could not be drawn: {error}")))?;
        let started = gpui_shell::with_current_app(|cx| {
            cx.spawn(async move |cx| {
                let drawn = receive.recv().await.map_err(|_| "drawing the frame stopped".to_string()).and_then(|drawn| drawn);
                let result = drawn.and_then(|mut rgba| match &target {
                    Target::Bytes => {
                        if bgra {
                            super::swap_red_blue(&mut rgba);
                        }
                        Ok(HostValue::Object(vec![
                            ("bytes".into(), HostValue::Bytes(rgba)),
                            ("width".into(), width.into()),
                            ("height".into(), height.into()),
                        ]))
                    }
                    Target::Pixels(id) => {
                        super::swap_red_blue(&mut rgba);
                        super::with_picture(id, |picture| {
                            picture.bgra = rgba;
                            picture.changed = true;
                            Ok(())
                        })
                        .map_err(|error| error.message().to_owned())?;
                        let _ = cx.update(|cx| cx.refresh_windows());
                        Ok(HostValue::Null)
                    }
                    Target::Export { id, at } => {
                        super::swap_red_blue(&mut rgba);
                        super::encode::add_frame(id, rgba, *at)?;
                        Ok(HostValue::Null)
                    }
                });
                let _ = done.send(result).await;
            })
            .detach();
        });
        if started.is_none() {
            return Err(HostError::new("media.compose is called from a view"));
        }
        Ok(async move { answer.recv().await.map_err(|_| HostError::new("drawing the frame stopped"))?.map_err(HostError::new) })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(frame: &[u8], width: u32, x: u32, y: u32) -> [u8; 3] {
        let i = ((y * width + x) * 4) as usize;
        [frame[i], frame[i + 1], frame[i + 2]]
    }

    #[test]
    fn layers_are_placed_faded_clipped_and_drawn_in_order() {
        let red = tiny_skia::Color::from_rgba8(255, 0, 0, 255);
        let blue = tiny_skia::Color::from_rgba8(0, 0, 255, 255);
        let base = |source, x, y, w, h| Layer { source, x, y, width: w, height: h, fit: Fit::Cover, opacity: 1., rotate: 0., clip: None };
        let layers = vec![
            base(Source::Fill { colour: red }, 0., 0., None, None),
            // Half-faded blue over the right half: purple there.
            Layer { opacity: 0.5, ..base(Source::Fill { colour: blue }, 50., 0., Some(50.), Some(100.)) },
            // A wipe: white only in the top quarter, whatever its box.
            Layer { clip: Some((0., 0., 100., 25.)), ..base(Source::Fill { colour: tiny_skia::Color::WHITE }, 0., 0., None, None) },
            // An SVG title: a green square drawn at the bottom left.
            base(Source::Svg { text: r##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#00ff00"/></svg>"##.into() }, 0., 80., Some(20.), Some(20.)),
        ];
        let frame = compose(&layers, 100, 100, tiny_skia::Color::BLACK).expect("a frame");
        assert_eq!(at(&frame, 100, 25, 50), [255, 0, 0], "red under nothing");
        let purple = at(&frame, 100, 75, 50);
        assert!((purple[0] as i32 - 128).abs() < 4 && (purple[2] as i32 - 127).abs() < 4, "half blue over red: {purple:?}");
        assert_eq!(at(&frame, 100, 50, 10), [255, 255, 255], "the wiped-in white at the top");
        assert_eq!(at(&frame, 100, 10, 90), [0, 255, 0], "the drawing scaled to its box");
    }

    #[test]
    fn text_in_an_svg_is_drawn_with_the_systems_fonts() {
        let title = r##"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="60"><text x="10" y="45" font-family="Helvetica, Arial, sans-serif" font-size="40" fill="#ffffff">Hello</text></svg>"##;
        let layers = vec![Layer { source: Source::Svg { text: title.into() }, x: 0., y: 0., width: Some(200.), height: Some(60.), fit: Fit::Contain, opacity: 1., rotate: 0., clip: None }];
        let frame = compose(&layers, 200, 60, tiny_skia::Color::BLACK).expect("a frame");
        let lit = frame.chunks_exact(4).filter(|p| p[0] > 200).count();
        assert!(lit > 300, "the word is drawn ({lit} white pixels)");
    }
}

#[cfg(test)]
mod speed {
    use super::*;

    /// How long a 1280×720 frame of a video, a picture-in-picture and a title takes, decoding forward.
    #[test]
    fn a_frame_with_video_and_a_title_is_quick() {
        let path = std::env::var("SPACES_MEDIA_CLIP").unwrap_or_default();
        if path.is_empty() || !std::path::Path::new(&path).exists() {
            eprintln!("SPACES_MEDIA_CLIP not set: skipped");
            return;
        }
        let title = r##"<svg xmlns="http://www.w3.org/2000/svg" width="600" height="90"><rect width="600" height="90" rx="16" fill="#000000aa"/><text x="30" y="62" font-family="Helvetica" font-size="48" fill="#fff">A title over video</text></svg>"##;
        let started = std::time::Instant::now();
        for index in 0..30 {
            let time = Duration::from_secs_f64(1. + index as f64 / 30.);
            let base = |source, x, y, w, h, fit| Layer { source, x, y, width: w, height: h, fit, opacity: 1., rotate: 0., clip: None };
            let layers = vec![
                base(Source::Video { path: path.clone(), time }, 0., 0., None, None, Fit::Cover),
                Layer { opacity: 0.9, rotate: 3., ..base(Source::Video { path: path.clone(), time: time + Duration::from_secs(4) }, 860., 40., Some(380.), Some(214.), Fit::Contain) },
                base(Source::Svg { text: title.into() }, 60., 580., Some(600.), Some(90.), Fit::Contain),
            ];
            compose(&layers, 1280, 720, tiny_skia::Color::BLACK).expect("a frame");
        }
        eprintln!("30 frames in {:?} ({:?} a frame)", started.elapsed(), started.elapsed() / 30);
        for (name, which) in [("video only", 0usize), ("pip only", 1), ("title only", 2)] {
            let started = std::time::Instant::now();
            for index in 0..30 {
                let time = Duration::from_secs_f64(5. + index as f64 / 30.);
                let base = |source, x, y, w, h, fit| Layer { source, x, y, width: w, height: h, fit, opacity: 1., rotate: 0., clip: None };
                let layer = match which {
                    0 => base(Source::Video { path: path.clone(), time }, 0., 0., None, None, Fit::Cover),
                    1 => Layer { rotate: 3., ..base(Source::Video { path: path.clone(), time }, 860., 40., Some(380.), Some(214.), Fit::Contain) },
                    _ => base(Source::Svg { text: title.into() }, 60., 580., Some(600.), Some(90.), Fit::Contain),
                };
                compose(&[layer], 1280, 720, tiny_skia::Color::BLACK).expect("a frame");
            }
            eprintln!("{name}: {:?} a frame", started.elapsed() / 30);
        }
    }
}
