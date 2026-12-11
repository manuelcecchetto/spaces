//! Spaces: `Dissolve`, what a picture of the window showed in the place of this element, falling apart into
//! pieces that blow away (see `PATCH.md`).
//!
//! The window is pictured first (the host's `window.snapshot`); a `Dissolve` laid where something was then paints
//! that something from the picture, and lets it go: the left side first, each piece drifting up and to the right and
//! shrinking to nothing. Only what stood out from the place's own background goes as pieces; the background is left
//! out, so what lies under the element shows through it. One element paints every piece, from one texture, with no
//! layout of its own, so pieces of a few points over a whole page are cheap.

use std::{
    cell::RefCell,
    collections::HashMap,
    sync::Arc,
    time::Duration,
};
use instant::Instant;

use gpui_shell::{
    ArgumentDescriptor, ArgumentSchema, ComponentArgument, ComponentDescriptor, ComponentMaterializer,
    ComponentPayload, ComponentRegistry, ConstructorDescriptor, MaterializeRequest, MethodDescriptor, RegistryError,
    anyhow,
    gpui::{
        self, App, Bounds, Corners, ImgResourceLoader, IntoElement as _, ParentElement as _, Pixels, Refineable as _,
        RenderImage, Resource, SharedString, Styled as _, Window, canvas, point, px, size,
    },
};

/// How long a piece takes to blow away (its own is between 0.7 and 1.3 of this), how long the left side goes before
/// the right, how much a piece's start is scattered, and how far a piece drifts, in points.
const DURATION: f32 = 0.56;
const SWEEP: f32 = 0.38;
const SCATTER: f32 = 0.14;
const DRIFT: f32 = 64.;
/// How far a pixel may be from the place's background, in any channel, and still be background.
const NEAR: i32 = 14;

#[derive(Clone)]
struct DissolvePayload {
    key: SharedString,
    src: SharedString,
}

#[derive(Clone, Copy)]
enum DissolveOp {
    Piece(f32),
}

struct DissolveMaterializer;

impl ComponentMaterializer for DissolveMaterializer {
    fn materialize(&self, mut request: MaterializeRequest<'_>) -> anyhow::Result<gpui::AnyElement> {
        let payload = request
            .payload()
            .downcast_ref::<DissolvePayload>()
            .ok_or_else(|| anyhow::anyhow!("Dissolve received an incompatible payload"))?
            .clone();
        anyhow::ensure!(request.children_len() == 0, "Dissolve does not accept children");
        let piece = request
            .methods()
            .filter_map(|method| method.payload().downcast_ref::<DissolveOp>())
            .fold(8., |_, DissolveOp::Piece(points)| *points);
        let mut element = gpui::div().child(
            canvas(|_, _, _| {}, move |bounds, _, window, cx| paint(&payload, piece, bounds, window, cx)).size_full(),
        );
        element.style().refine(&request.take_style());
        Ok(element.into_any_element())
    }
}

/// One piece: where it is in the element, and how it goes.
struct Piece {
    at: gpui::Point<f32>,
    delay: f32,
    duration: f32,
    drift: gpui::Point<f32>,
}

/// What an element of a key dissolves: its part of the picture with the background left out, the pieces that hold
/// something, and when they set off.
struct Dust {
    started: Instant,
    image: Option<Arc<RenderImage>>,
    side: f32,
    pieces: Vec<Piece>,
}

thread_local! {
    static DUST: RefCell<HashMap<SharedString, Dust>> = RefCell::new(HashMap::new());
}

fn paint(payload: &DissolvePayload, side: f32, bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App) {
    let made = DUST.with_borrow(|dust| dust.contains_key(&payload.key));
    if !made {
        let resource = Resource::Embedded(payload.src.clone());
        let picture = match window.use_asset::<ImgResourceLoader>(&resource, cx) {
            Some(Ok(picture)) => picture,
            // Still being read: the next frame looks again.
            None => return window.request_animation_frame(),
            Some(Err(_)) => {
                DUST.with_borrow_mut(|dust| dust.insert(payload.key.clone(), Dust { started: Instant::now(), image: None, side, pieces: Vec::new() }));
                return;
            }
        };
        let scale = picture.size(0).width.0 as f32 / window.viewport_size().width.as_f32().max(1.);
        let made = cut(&picture, bounds, scale, side);
        DUST.with_borrow_mut(|dust| {
            // What dissolved long ago is forgotten.
            dust.retain(|_, old| old.started.elapsed() < Duration::from_secs(30));
            dust.insert(payload.key.clone(), made);
        });
    }
    let more = DUST.with_borrow(|dust| {
        let Some(dust) = dust.get(&payload.key) else { return false };
        let Some(image) = dust.image.clone() else { return false };
        let elapsed = dust.started.elapsed().as_secs_f32();
        let mut more = false;
        for piece in &dust.pieces {
            let progress = ((elapsed - piece.delay) / piece.duration).clamp(0., 1.);
            if progress >= 1. {
                continue;
            }
            more = true;
            // Slow at first, then away: dust taken by the wind.
            let eased = progress * progress;
            let shrink = 1. - eased;
            let side = dust.side * shrink;
            let origin = point(
                bounds.origin.x + px(piece.at.x + piece.drift.x * eased + (dust.side - side) / 2.),
                bounds.origin.y + px(piece.at.y + piece.drift.y * eased + (dust.side - side) / 2.),
            );
            // The whole part, made as small as the piece and placed so the piece's own pixels land on it.
            let whole = Bounds::new(
                point(origin.x - px(piece.at.x * shrink), origin.y - px(piece.at.y * shrink)),
                size(bounds.size.width * shrink, bounds.size.height * shrink),
            );
            let _ = window.paint_image(Bounds::new(origin, size(px(side), px(side))), whole, Corners::default(), image.clone(), 0, false);
        }
        more
    });
    if more {
        window.request_animation_frame();
    }
}

/// The part of `picture` under `bounds` (in points, `scale` pixels a point), with what is near its commonest colour
/// made clear, and the pieces `side` points square that hold something.
fn cut(picture: &RenderImage, bounds: Bounds<Pixels>, scale: f32, side: f32) -> Dust {
    let started = Instant::now();
    let empty = || Dust { started, image: None, side, pieces: Vec::new() };
    let Some(bytes) = picture.as_bytes(0) else { return empty() };
    let full = picture.size(0);
    let (full_width, full_height) = (full.width.0.max(0) as u32, full.height.0.max(0) as u32);
    let pixel = |points: f32| (points * scale).round().max(0.) as u32;
    let left = pixel(bounds.origin.x.as_f32()).min(full_width);
    let top = pixel(bounds.origin.y.as_f32()).min(full_height);
    let width = pixel(bounds.size.width.as_f32()).min(full_width - left);
    let height = pixel(bounds.size.height.as_f32()).min(full_height - top);
    if width == 0 || height == 0 {
        return empty();
    }
    let at = |x: u32, y: u32| {
        let index = ((top + y) * full_width + left + x) as usize * 4;
        [bytes[index], bytes[index + 1], bytes[index + 2], bytes[index + 3]]
    };
    // The place's background: its commonest colour, a few bits a channel, from every fourth pixel.
    let mut counts = HashMap::<[u8; 4], u32>::new();
    for y in (0..height).step_by(4) {
        for x in (0..width).step_by(4) {
            *counts.entry(at(x, y).map(|channel| channel >> 3)).or_default() += 1;
        }
    }
    let base = counts.into_iter().max_by_key(|&(_, count)| count).map(|(bits, _)| bits.map(|b| i32::from(b) * 8 + 4)).unwrap_or_default();
    let near = |p: [u8; 4]| (0..4).all(|channel| (i32::from(p[channel]) - base[channel]).abs() <= NEAR);

    let columns = (bounds.size.width.as_f32() / side).ceil().max(1.) as u32;
    let rows = (bounds.size.height.as_f32() / side).ceil().max(1.) as u32;
    let mut held = vec![false; (columns * rows) as usize];
    let mut part = vec![0u8; (width * height * 4) as usize];
    for y in 0..height {
        for x in 0..width {
            let p = at(x, y);
            if near(p) {
                continue;
            }
            let index = ((y * width + x) * 4) as usize;
            part[index..index + 4].copy_from_slice(&p);
            let cell = ((y as f32 / scale / side) as u32).min(rows - 1) * columns + ((x as f32 / scale / side) as u32).min(columns - 1);
            held[cell as usize] = true;
        }
    }
    let Some(buffer) = image::RgbaImage::from_raw(width, height, part) else { return empty() };
    let image = Arc::new(RenderImage::new(smallvec::smallvec![image::Frame::new(buffer)]));

    let mut pieces = Vec::new();
    for row in 0..rows {
        for column in 0..columns {
            let n = row * columns + column;
            if !held[n as usize] {
                continue;
            }
            // The same numbers for a piece every time, from where it is.
            let chance = |k: f32| {
                let x = ((n + 1) as f32 * 12.9898 + k * 78.233).sin() * 43758.547;
                x - x.floor()
            };
            let across = if columns == 1 { 0. } else { column as f32 / (columns - 1) as f32 };
            pieces.push(Piece {
                at: point(column as f32 * side, row as f32 * side),
                delay: across * SWEEP + chance(1.) * SCATTER,
                duration: DURATION * (0.7 + chance(2.) * 0.6),
                drift: point((0.4 + chance(3.)) * DRIFT, -(0.3 + chance(4.)) * DRIFT * 0.8 + (chance(5.) - 0.5) * side),
            });
        }
    }
    Dust { started, image: Some(image), side, pieces }
}

pub(super) fn register(registry: &mut ComponentRegistry) -> Result<(), RegistryError> {
    registry.register(
        ComponentDescriptor::new("Dissolve", Arc::new(DissolveMaterializer))
            .with_constructors(vec![ConstructorDescriptor::new(
                "Dissolve",
                vec![
                    ArgumentDescriptor::new("key", ArgumentSchema::String),
                    ArgumentDescriptor::new("src", ArgumentSchema::String),
                ],
                |arguments| match arguments {
                    [ComponentArgument::String(key), ComponentArgument::String(src)] => Ok(ComponentPayload::new(DissolvePayload {
                        key: key.clone().into(),
                        src: crate::scope::policy().asset(src.clone()).into(),
                    })),
                    _ => Err("Dissolve expects a key, and the path of a picture of the window".into()),
                },
            )])
            .with_methods(vec![
                MethodDescriptor::new(
                    "piece",
                    vec![ArgumentDescriptor::new("points", ArgumentSchema::Number)],
                    |arguments| match arguments {
                        [ComponentArgument::Number(points)] if points.is_finite() && (2.0..=64.0).contains(points) => {
                            Ok(ComponentPayload::new(DissolveOp::Piece(*points as f32)))
                        }
                        _ => Err("Dissolve.piece expects a size in points from 2 to 64".into()),
                    },
                )
                .with_documentation("Sets the side of a piece in points; 8 when not set."),
            ])
            .with_documentation(
                "What a picture of the window (from the host's window snapshot) showed where this element is, falling \
                 apart into pieces that drift up and to the right and shrink away, the left side first, from the \
                 first frame it is drawn. Only what stands out from the place's background goes as pieces; the \
                 background is left out. `key` names one dissolve: drawn again with the same key, it goes on where \
                 it was. Size it as what it stands for, at the same place in the window.",
            ),
    )?;
    Ok(())
}
