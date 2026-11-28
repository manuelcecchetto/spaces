//! Native GPUI path materialization.

use std::{cell::RefCell, rc::Rc};

use gpui::{
    App, Bounds, Element, ElementId, GlobalElementId, InspectorElementId, IntoElement, LayoutId,
    Pixels, Point, Refineable as _, Size, Style, StyleRefinement, Window, point, px,
};

use crate::{spec::BackgroundSpec, value::Bridged};

#[derive(Clone, Copy, Debug)]
enum Coordinate {
    Pixels(f32),
    Percent(f32),
}

impl Coordinate {
    fn parse(value: &Bridged) -> Option<Self> {
        match value {
            Bridged::Number(value) if value.is_finite() => Some(Self::Pixels(*value as f32)),
            Bridged::Str(value) => value
                .strip_suffix('%')
                .and_then(|value| value.parse::<f32>().ok())
                .filter(|value| value.is_finite())
                .map(|value| Self::Percent(value / 100.)),
            _ => None,
        }
    }

    fn resolve(self, length: Pixels) -> Pixels {
        match self {
            Self::Pixels(value) => px(value),
            Self::Percent(value) => length * value,
        }
    }

    fn write(self, out: &mut String) {
        match self {
            Self::Pixels(value) => out.push_str(&format!("{value}")),
            Self::Percent(value) => out.push_str(&format!("{}%", value * 100.)),
        }
    }
}

type Pair = (Coordinate, Coordinate);

fn pair(args: &[Bridged], offset: usize) -> Option<Pair> {
    Some((
        Coordinate::parse(args.get(offset)?)?,
        Coordinate::parse(args.get(offset + 1)?)?,
    ))
}

fn resolve(pair: Pair, size: Size<Pixels>) -> Point<Pixels> {
    point(pair.0.resolve(size.width), pair.1.resolve(size.height))
}

#[derive(Clone, Copy, Debug)]
enum Command {
    MoveTo(Pair),
    LineTo(Pair),
    CurveTo(Pair, Pair),
    CubicBezierTo(Pair, Pair, Pair),
    ArcTo {
        radii: Pair,
        rotation: Pixels,
        large_arc: bool,
        sweep: bool,
        to: Pair,
    },
    Close,
}

/// The triangles of a path as last drawn, at the element's corner, with what
/// they were made for. One entry, because a path is drawn one way at a time.
struct Kept {
    fill: bool,
    stroke_width: Pixels,
    size: Size<Pixels>,
    path: gpui::Path<Pixels>,
}

/// What `PathBuilder.build()` made, held natively for as long as the script
/// holds the path.
///
/// Until this existed a path was its commands in a JavaScript array, and every
/// `window.paint_path` sent them across one call per command, on every frame,
/// to be parsed, built and tessellated again in prepaint: a whiteboard of
/// freehand lines spent most of each frame of a pan repeating that. Now the
/// commands cross once, when the path is built, and the triangles are kept
/// with them: a script that keeps its `Path` between renders pays one call
/// and one copy of the vertices to draw it again, wherever it has moved.
pub(crate) struct PathGeometry {
    commands: Vec<Command>,
    dash_array: Vec<Pixels>,
    /// Whether any coordinate is a share of the element's box, so that the
    /// shape depends on its size.
    relative: bool,
    kept: RefCell<Option<Kept>>,
}

impl PathGeometry {
    /// The commands as the script recorded them: a name and its arguments.
    /// `None` when one of them is not a path command or has an argument that
    /// is not one; the builder checks both before this is reached.
    pub(crate) fn parse<'a>(
        commands: impl IntoIterator<Item = (&'a str, &'a [Bridged])>,
    ) -> Option<Self> {
        let mut parsed = Vec::new();
        let mut dash_array = Vec::new();
        for (name, args) in commands {
            parsed.push(match name {
                "move_to" => Command::MoveTo(pair(args, 0)?),
                "line_to" => Command::LineTo(pair(args, 0)?),
                "curve_to" => Command::CurveTo(pair(args, 0)?, pair(args, 2)?),
                "cubic_bezier_to" => {
                    Command::CubicBezierTo(pair(args, 0)?, pair(args, 2)?, pair(args, 4)?)
                }
                "arc_to" => Command::ArcTo {
                    radii: pair(args, 0)?,
                    rotation: args.get(2)?.as_pixels().ok()?,
                    large_arc: args.get(3)?.is_truthy(),
                    sweep: args.get(4)?.is_truthy(),
                    to: pair(args, 5)?,
                },
                "close" => Command::Close,
                "dash_array" => {
                    // The first one wins, as it did when the commands were
                    // searched for it.
                    if dash_array.is_empty() {
                        dash_array = args
                            .iter()
                            .filter_map(|value| value.as_pixels().ok())
                            .collect();
                    }
                    continue;
                }
                _ => return None,
            });
        }
        let relative = parsed.iter().any(|command| {
            let relative = |pair: &Pair| {
                matches!(pair.0, Coordinate::Percent(_)) || matches!(pair.1, Coordinate::Percent(_))
            };
            match command {
                Command::MoveTo(to) | Command::LineTo(to) => relative(to),
                Command::CurveTo(to, control) => relative(to) || relative(control),
                Command::CubicBezierTo(to, a, b) => relative(to) || relative(a) || relative(b),
                Command::ArcTo { radii, to, .. } => relative(radii) || relative(to),
                Command::Close => false,
            }
        });
        Some(Self {
            commands: parsed,
            dash_array,
            relative,
            kept: RefCell::new(None),
        })
    }

    /// The commands in words, for the description's dump.
    pub(crate) fn describe(&self) -> String {
        let mut out = String::new();
        let call = |out: &mut String, name: &str, pairs: &[Pair]| {
            out.push_str(&format!(" :{name}("));
            for (index, pair) in pairs.iter().enumerate() {
                if index > 0 {
                    out.push_str(", ");
                }
                pair.0.write(out);
                out.push_str(", ");
                pair.1.write(out);
            }
            out.push(')');
        };
        for command in &self.commands {
            match command {
                Command::MoveTo(to) => call(&mut out, "move_to", &[*to]),
                Command::LineTo(to) => call(&mut out, "line_to", &[*to]),
                Command::CurveTo(to, control) => call(&mut out, "curve_to", &[*to, *control]),
                Command::CubicBezierTo(to, a, b) => {
                    call(&mut out, "cubic_bezier_to", &[*to, *a, *b])
                }
                Command::ArcTo { radii, to, .. } => call(&mut out, "arc_to", &[*radii, *to]),
                Command::Close => out.push_str(" :close()"),
            }
        }
        if !self.dash_array.is_empty() {
            out.push_str(&format!(" :dash_array({:?})", self.dash_array));
        }
        out
    }

    /// Tessellates the path with its box's corner at the origin.
    fn tessellate(
        &self,
        fill: bool,
        stroke_width: Pixels,
        size: Size<Pixels>,
    ) -> Option<gpui::Path<Pixels>> {
        let mut builder = if fill {
            gpui::PathBuilder::fill()
        } else {
            gpui::PathBuilder::stroke(stroke_width)
        };
        if !self.dash_array.is_empty() {
            builder = builder.dash_array(&self.dash_array);
        }
        for command in &self.commands {
            match *command {
                Command::MoveTo(to) => builder.move_to(resolve(to, size)),
                Command::LineTo(to) => builder.line_to(resolve(to, size)),
                Command::CurveTo(to, control) => {
                    builder.curve_to(resolve(to, size), resolve(control, size))
                }
                Command::CubicBezierTo(to, a, b) => {
                    builder.cubic_bezier_to(resolve(to, size), resolve(a, size), resolve(b, size))
                }
                Command::ArcTo {
                    radii,
                    rotation,
                    large_arc,
                    sweep,
                    to,
                } => builder.arc_to(
                    resolve(radii, size),
                    rotation,
                    large_arc,
                    sweep,
                    resolve(to, size),
                ),
                Command::Close => builder.close(),
            }
        }
        builder.build().ok()
    }

    /// The path's triangles for an element at `bounds`: the kept ones moved
    /// there, when they were made the same way (and for the same size, if the
    /// shape depends on it), and new ones otherwise.
    fn build(
        &self,
        fill: bool,
        stroke_width: Pixels,
        bounds: Bounds<Pixels>,
    ) -> Option<gpui::Path<Pixels>> {
        let mut kept = self.kept.borrow_mut();
        let usable = kept.as_ref().is_some_and(|kept| {
            kept.fill == fill
                && kept.stroke_width == stroke_width
                && (!self.relative || kept.size == bounds.size)
        });
        if !usable {
            *kept = self
                .tessellate(fill, stroke_width, bounds.size)
                .map(|path| Kept {
                    fill,
                    stroke_width,
                    size: bounds.size,
                    path,
                });
        }
        let mut path = kept.as_ref()?.path.clone();
        for vertex in &mut path.vertices {
            vertex.xy_position = vertex.xy_position + bounds.origin;
        }
        path.bounds.origin = path.bounds.origin + bounds.origin;
        Some(path)
    }
}

/// A path's geometry as a description carries it: the same `Rc` the script's
/// `Path` holds. Two are equal when they are the same geometry, which is all
/// a description needs to tell and costs nothing to ask.
#[derive(Clone)]
pub(crate) struct SharedGeometry(pub(crate) Rc<PathGeometry>);

impl PartialEq for SharedGeometry {
    fn eq(&self, other: &Self) -> bool {
        Rc::ptr_eq(&self.0, &other.0)
    }
}

impl std::fmt::Debug for SharedGeometry {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0.describe())
    }
}

pub(crate) struct NativePath {
    fill: bool,
    background: BackgroundSpec,
    stroke_width: Pixels,
    geometry: Rc<PathGeometry>,
    style: StyleRefinement,
}

impl NativePath {
    pub(crate) fn new(
        fill: bool,
        background: BackgroundSpec,
        stroke_width: f32,
        geometry: Rc<PathGeometry>,
        style: StyleRefinement,
    ) -> Self {
        Self {
            fill,
            background,
            stroke_width: px(stroke_width),
            geometry,
            style,
        }
    }

    /// An invalid colour draws nothing rather than failing the frame, as it
    /// always has for a path.
    fn background(&self) -> Option<gpui::Background> {
        self.background.resolve().ok()
    }

    fn build(&self, bounds: Bounds<Pixels>) -> Option<gpui::Path<Pixels>> {
        self.geometry.build(self.fill, self.stroke_width, bounds)
    }
}

impl IntoElement for NativePath {
    type Element = Self;

    fn into_element(self) -> Self::Element {
        self
    }
}

impl Element for NativePath {
    type RequestLayoutState = ();
    type PrepaintState = Option<gpui::Path<Pixels>>;

    fn id(&self) -> Option<ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (LayoutId, Self::RequestLayoutState) {
        let mut style = Style::default();
        style.refine(&self.style);
        (window.request_layout(style, [], cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut Self::RequestLayoutState,
        _: &mut Window,
        _: &mut App,
    ) -> Self::PrepaintState {
        self.build(bounds)
    }

    fn paint(
        &mut self,
        _: Option<&GlobalElementId>,
        _: Option<&InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut Self::RequestLayoutState,
        path: &mut Self::PrepaintState,
        window: &mut Window,
        _: &mut App,
    ) {
        if let Some(path) = path.take() {
            if let Some(background) = self.background() {
                window.paint_path(path, background);
            }
        }
    }
}
