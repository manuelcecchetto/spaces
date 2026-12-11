//! Spaces: the spinner and the shimmering text, moved on a steady clock of about twelve steps a second instead
//! of every display refresh (see `PATCH.md`).
//!
//! An animation asks GPUI for the next frame, and that frame redraws the view it is in and every view around it: a
//! spinner in a sidebar redraws the whole window sixty or more times a second. While an agent worked, that took a
//! fifth of a core. Here each element works out where it is from the clock, and the view it is in is drawn again at
//! the next step of the clock, once however many of them it holds. The steps fall on the same instants for every view,
//! so the views animating at once are drawn in one frame.
//!
//! Each one is also a view of its own (`own`), so a step draws only it: gpui-fast draws the views around it again
//! from the last frame and splices it in where it was. Drawn straight into the script view it sits in, every step
//! built that whole view again (the sidebar and everything in the window's frame, about 15 ms), which kept the window
//! at 20 to 27 % of a core while an updater ran or an agent worked (2026-11-16).
//!
//! The shimmer's painting is gpui-component 0.9.1's `ShimmerGlyphs` (Apache-2.0), unchanged but for where its phase
//! comes from.

use std::{
    cell::RefCell,
    collections::HashSet,
    sync::OnceLock,
    time::Duration,
};
use instant::Instant;

use gpui_component::{ActiveTheme as _, Colorize as _, IconName, shimmer::ShimmerSpread};
use gpui_shell::gpui::{
    self, AnyElement, AppContext as _, Context, Entity, Render,
    App, Bounds, ContentMask, Element, ElementId, EntityId, GlobalElementId, Hsla,
    InspectorElementId, IntoElement, LayoutId, LineLayout, ParentElement as _, PathBuilder, Pixels,
    Point, RenderOnce, SharedString, StyleRefinement, Styled, StyledText, TextAlign, Window,
    WrapBoundary, canvas, div, point, px, size,
};

/// How long one step of the clock lasts.
const STEP: Duration = Duration::from_millis(83);

/// The time since the first animated element was drawn: the clock every step is counted from.
fn clock() -> Duration {
    static ORIGIN: OnceLock<Instant> = OnceLock::new();
    ORIGIN.get_or_init(Instant::now).elapsed()
}

thread_local! {
    /// The views that are already to be drawn at the next step.
    static WAITING: RefCell<HashSet<EntityId>> = RefCell::new(HashSet::new());
}

/// Has the view being drawn drawn again at the next step of the clock, once however often it is asked.
fn next_step(window: &Window, cx: &App) {
    let view = window.current_view();
    if !WAITING.with_borrow_mut(|waiting| waiting.insert(view)) {
        return;
    }
    let step = STEP.as_nanos();
    let wait = Duration::from_nanos((step - clock().as_nanos() % step) as u64);
    window
        .spawn(cx, async move |cx| {
            cx.background_executor().timer(wait).await;
            WAITING.with_borrow_mut(|waiting| waiting.remove(&view));
            let _ = cx.update(|_, cx| cx.notify(view));
        })
        .detach();
}

/// The step of the clock this frame is drawn at, and the view asked to be drawn again at the next one; 0 and nothing
/// asked when the person asked the system for reduced motion.
fn step(window: &Window, cx: &App) -> u64 {
    if cx.reduce_motion() {
        return 0;
    }
    next_step(window, cx);
    (clock().as_nanos() / STEP.as_nanos()) as u64
}

/// A paced element as a view of its own, with what it was made from so it is drawn again only when that changes.
struct Own<T> {
    element: T,
    made_from: u64,
}

impl<T: IntoElement + Clone + 'static> Render for Own<T> {
    fn render(&mut self, _window: &mut Window, _cx: &mut Context<Self>) -> impl IntoElement {
        self.element.clone()
    }
}

/// `element` drawn as a view of its own, kept from frame to frame in the state of the element `id` names. Kept there
/// rather than with `use_keyed_state`, which has the view around it observe the state, and so drawn again at each step.
pub(super) fn own<T: IntoElement + Clone + std::fmt::Debug + 'static>(
    element: T,
    id: ElementId,
    window: &mut Window,
    cx: &mut App,
) -> AnyElement {
    use std::hash::{Hash as _, Hasher as _};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    format!("{element:?}").hash(&mut hasher);
    let made_from = hasher.finish();
    let view: Entity<Own<T>> = window.with_global_id(id, |global_id, window| {
        window.with_element_state(global_id, |state: Option<Entity<Own<T>>>, _window| {
            let view = state.unwrap_or_else(|| cx.new(|_| Own { element: element.clone(), made_from }));
            (view.clone(), view)
        })
    });
    view.update(cx, |own, cx| {
        if own.made_from != made_from {
            *own = Own { element, made_from };
            cx.notify();
        }
    });
    view.into_any_element()
}

/// An activity indicator: eight spokes around a centre, the brightest one stepping round once a little more than a
/// second, the ones behind it fading, like the system's. With the circle icon, a quarter arc turning in steps.
#[derive(Clone, Debug)]
pub(super) struct Spinner {
    pub size: Pixels,
    pub color: Option<Hsla>,
    pub circle: bool,
}

impl IntoElement for Spinner {
    type Element = gpui::ViewElement<Self>;

    fn into_element(self) -> Self::Element {
        gpui::ViewElement::new(self)
    }
}

impl RenderOnce for Spinner {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let step = step(window, cx);
        let size = self.size;
        if self.circle {
            let turn = (step % 12) as f32 / 12.;
            let icon = gpui_component::Icon::new(IconName::LoaderCircle).size(size);
            let icon = match self.color {
                Some(color) => icon.text_color(color),
                None => icon,
            };
            return icon.transform(gpui::Transformation::rotate(gpui::percentage(turn))).into_any_element();
        }
        let color = self.color;
        div()
            .flex_none()
            .size(size)
            .child(
                canvas(
                    |_, _, _| {},
                    move |bounds, _, window, _| {
                        let color = color.unwrap_or_else(|| window.text_style().color);
                        paint_spokes(bounds, step, color, window);
                    },
                )
                .size_full(),
            )
            .into_any_element()
    }
}

/// Eight rounded spokes; the one at `step` (from the top, clockwise) brightest.
fn paint_spokes(bounds: Bounds<Pixels>, step: u64, color: Hsla, window: &mut Window) {
    const SPOKES: u64 = 8;
    let side = bounds.size.width.min(bounds.size.height).as_f32();
    let centre = bounds.center();
    let (inner, outer) = (side * 0.24, side * 0.46);
    let half = (side * 0.055).max(0.6);
    let head = step % SPOKES;
    for spoke in 0..SPOKES {
        let angle = std::f32::consts::TAU * spoke as f32 / SPOKES as f32 - std::f32::consts::FRAC_PI_2;
        let (along, across) = ((angle.cos(), angle.sin()), (-angle.sin(), angle.cos()));
        let at = |radius: f32, side: f32| {
            point(
                centre.x + px(along.0 * radius + across.0 * side),
                centre.y + px(along.1 * radius + across.1 * side),
            )
        };
        // A capsule: one side out, a round end, the other side back, a round end.
        let mut path = PathBuilder::fill();
        path.move_to(at(inner, -half));
        path.line_to(at(outer, -half));
        path.arc_to(point(px(half), px(half)), px(0.), false, true, at(outer, half));
        path.line_to(at(inner, half));
        path.arc_to(point(px(half), px(half)), px(0.), false, true, at(inner, -half));
        path.close();
        let behind = (head + SPOKES - spoke) % SPOKES;
        let opacity = (1. - behind as f32 * 0.11).max(0.24);
        if let Ok(path) = path.build() {
            window.paint_path(path, color.opacity(color.a * opacity));
        }
    }
}

/// Text with a soft light passing over it, as gpui-component's `ShimmerText`, on the steady clock.
#[derive(Clone, Debug)]
pub(super) struct ShimmerText {
    pub text: SharedString,
    pub duration: Duration,
    pub spread: ShimmerSpread,
    pub reverse: bool,
    pub style: StyleRefinement,
}

impl Styled for ShimmerText {
    fn style(&mut self) -> &mut StyleRefinement {
        &mut self.style
    }
}

impl IntoElement for ShimmerText {
    type Element = gpui::ViewElement<Self>;

    fn into_element(self) -> Self::Element {
        gpui::ViewElement::new(self)
    }
}

impl RenderOnce for ShimmerText {
    fn render(self, window: &mut Window, cx: &mut App) -> impl IntoElement {
        let mut container = div().min_w_0();
        *container.style() = self.style;
        if cx.reduce_motion() {
            return container.child(StyledText::new(self.text));
        }
        let at = step(window, cx) as u128 * STEP.as_nanos();
        let cycle = self.duration.as_nanos().max(1);
        let phase = (at % cycle) as f32 / cycle as f32;
        let tokens = cx.theme().semantic_tokens();
        container.child(ShimmerGlyphs {
            text: StyledText::new(self.text),
            highlight_color: None,
            background: tokens.colors.background,
            foreground: tokens.colors.foreground,
            dark: cx.theme().is_dark(),
            spread: self.spread,
            phase: if self.reverse { 1. - phase } else { phase },
        })
    }
}

// From here to the end: gpui-component 0.9.1, `src/shimmer.rs`.

const SHIMMER_LAYER_COUNT: usize = 12;
/// How far the band takes the text toward the far end of lightness.
const SHIMMER_MIX: f32 = 0.6;

struct ShimmerGlyphs {
    text: StyledText,
    highlight_color: Option<Hsla>,
    background: Hsla,
    foreground: Hsla,
    dark: bool,
    spread: ShimmerSpread,
    phase: f32,
}

impl ShimmerGlyphs {
    fn paint_highlight(&self, bounds: Bounds<Pixels>, window: &mut Window, cx: &mut App) {
        let masks = std::array::from_fn::<_, SHIMMER_LAYER_COUNT, _>(|layer| {
            shimmer_band_bounds(bounds, self.phase, self.spread, layer)
                .map(|bounds| ContentMask { bounds })
        });

        if masks.iter().all(Option::is_none) {
            return;
        }

        let color = shimmer_highlight_color(
            window.text_style().color,
            self.background,
            self.foreground,
            self.dark,
            self.highlight_color,
        );
        let layout = self.text.layout();
        let line_height = layout.line_height();
        let text_align = window.text_style().text_align;
        let mut line_origin = bounds.origin;

        window.paint_layer(bounds, |window| {
            for wrapped_line in layout.line_layouts() {
                let line = &wrapped_line.unwrapped_layout;
                let baseline_offset = point(
                    px(0.),
                    (line_height - line.ascent - line.descent) / 2. + line.ascent,
                );
                let mut wraps = wrapped_line.wrap_boundaries.iter().peekable();
                let mut glyph_origin = point(
                    shimmer_aligned_origin_x(
                        line_origin,
                        bounds.size.width,
                        px(0.),
                        text_align,
                        line,
                        wraps.peek().copied(),
                    ),
                    line_origin.y,
                );
                let mut previous_glyph_position = Point::default();

                for (run_index, run) in line.runs.iter().enumerate() {
                    let glyph_size = cx
                        .text_system()
                        .bounding_box(run.font_id, line.font_size)
                        .size;

                    for (glyph_index, glyph) in run.glyphs.iter().enumerate() {
                        glyph_origin.x += glyph.position.x - previous_glyph_position.x;

                        if wraps.peek().is_some_and(|wrap| {
                            wrap.run_ix == run_index && wrap.glyph_ix == glyph_index
                        }) {
                            wraps.next();
                            glyph_origin.x = shimmer_aligned_origin_x(
                                line_origin,
                                bounds.size.width,
                                glyph.position.x,
                                text_align,
                                line,
                                wraps.peek().copied(),
                            );
                            glyph_origin.y += line_height;
                        }

                        previous_glyph_position = glyph.position;

                        if glyph.is_emoji {
                            continue;
                        }

                        let glyph_bounds = Bounds::new(glyph_origin, glyph_size);
                        let paint_origin =
                            glyph_origin + baseline_offset + point(px(0.), glyph.position.y);

                        for mask in masks.iter().flatten() {
                            if !glyph_bounds.intersects(&mask.bounds) {
                                continue;
                            }

                            window.with_content_mask(Some(*mask), |window| {
                                let _ = window.paint_glyph(
                                    paint_origin,
                                    run.font_id,
                                    glyph.id,
                                    line.font_size,
                                    color,
                                );
                            });
                        }
                    }
                }

                line_origin.y += wrapped_line.size(line_height).height;
            }
        });
    }
}

impl IntoElement for ShimmerGlyphs {
    type Element = Self;

    fn into_element(self) -> Self::Element {
        self
    }
}

impl Element for ShimmerGlyphs {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        global_id: Option<&GlobalElementId>,
        inspector_id: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        self.text
            .request_layout(global_id, inspector_id, window, cx)
    }

    fn prepaint(
        &mut self,
        global_id: Option<&GlobalElementId>,
        inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        layout: &mut Self::RequestLayoutState,
        window: &mut Window,
        cx: &mut App,
    ) -> Self::PrepaintState {
        self.text
            .prepaint(global_id, inspector_id, bounds, layout, window, cx);
    }

    fn paint(
        &mut self,
        global_id: Option<&GlobalElementId>,
        inspector_id: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        layout: &mut Self::RequestLayoutState,
        prepaint: &mut Self::PrepaintState,
        window: &mut Window,
        cx: &mut App,
    ) {
        self.text.paint(
            global_id,
            inspector_id,
            bounds,
            layout,
            prepaint,
            window,
            cx,
        );
        self.paint_highlight(bounds, window, cx);
    }
}

fn shimmer_highlight_color(
    text: Hsla,
    background: Hsla,
    foreground: Hsla,
    dark: bool,
    override_color: Option<Hsla>,
) -> Hsla {
    // gpui-component sweeps toward the theme's background, or its foreground where the text is already that light.
    // The theme it reads is not always the one the text was coloured from (on a phone its tokens left the band the
    // text's own colour, 2026-11-18), so the band goes from the text's own lightness to the far end: lighter over dark
    // text, darker over light text. The tokens stay in the signature for an override's sake.
    let _ = (background, foreground);
    let highlight = override_color.unwrap_or_else(|| {
        let far = if text.l < 0.5 { 1. } else { 0. };
        text.mix_oklab(gpui::hsla(text.h, text.s, far, 1.), SHIMMER_MIX)
    });
    let peak_opacity: f32 = if dark { 0.6 } else { 0.75 };
    let layer_opacity = 1. - (1. - peak_opacity).powf(1. / SHIMMER_LAYER_COUNT as f32);

    highlight.opacity(layer_opacity)
}

fn shimmer_band_bounds(
    bounds: Bounds<Pixels>,
    phase: f32,
    spread: ShimmerSpread,
    layer: usize,
) -> Option<Bounds<Pixels>> {
    let width = bounds.size.width.as_f32();

    if width <= 0. || bounds.size.height <= px(0.) || layer >= SHIMMER_LAYER_COUNT {
        return None;
    }

    let half_width = match spread {
        ShimmerSpread::Relative(fraction) => width * fraction,
        ShimmerSpread::Absolute(length) => length.as_f32(),
    };
    let padding = half_width / width + 0.05;
    let center = phase.mul_add(1. + padding * 2., -padding) * width;
    let radius = half_width * (1. - layer as f32 / SHIMMER_LAYER_COUNT as f32);
    let left = (center - radius).max(0.);
    let right = (center + radius).min(width);

    (right > left).then(|| {
        Bounds::new(
            point(bounds.origin.x + px(left), bounds.origin.y),
            size(px(right - left), bounds.size.height),
        )
    })
}

fn shimmer_aligned_origin_x(
    origin: Point<Pixels>,
    align_width: Pixels,
    previous_glyph_x: Pixels,
    align: TextAlign,
    layout: &LineLayout,
    next_wrap: Option<&WrapBoundary>,
) -> Pixels {
    let line_end = next_wrap
        .map(|wrap| layout.runs[wrap.run_ix].glyphs[wrap.glyph_ix].position.x)
        .unwrap_or(layout.width);
    let line_width = line_end - previous_glyph_x;

    match align {
        TextAlign::Left => origin.x,
        TextAlign::Center => (origin.x * 2. + align_width - line_width) / 2.,
        TextAlign::Right => origin.x + align_width - line_width,
    }
}
