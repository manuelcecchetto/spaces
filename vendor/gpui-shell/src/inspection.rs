//! Opt-in per-runtime layout probe. Capture only boxes that actually paint,
//! in paint order, not the speculative passes of a virtual list.
use crate::spec::{Component, SpecNode};
use gpui::{AnyElement, App, Bounds, IntoElement, Pixels, Window};
use std::{
    cell::{Cell, RefCell},
    hash::{BuildHasher, RandomState},
    rc::Rc,
};

#[derive(Default)]
pub(crate) struct Inspection {
    pub active: Cell<bool>,
    overlay: RefCell<String>,
    salt: RandomState,
    frame: RefCell<Frame>,
}

#[derive(Default)]
struct Frame {
    parent: Option<usize>,
    rows: Vec<serde_json::Value>,
}

pub(crate) struct Record {
    probe: Rc<Inspection>,
    origin: Box<str>,
    kind: &'static str,
    key: Option<String>,
    fingerprint: Option<String>,
}

impl Inspection {
    pub fn toggle(&self, active: bool, overlay: String) {
        self.active.set(active);
        self.overlay.replace(overlay);
        self.begin();
    }

    pub fn begin(&self) {
        self.frame.replace(Frame::default());
    }

    pub fn read(&self) -> String {
        serde_json::to_string(&self.frame.borrow().rows).unwrap_or_default()
    }

    pub fn describe(
        self: &Rc<Self>,
        node: &SpecNode,
        component: &Component,
        key: Option<&str>,
    ) -> Option<Record> {
        if !self.active.get() {
            return None;
        }
        Some(Record {
            probe: self.clone(),
            origin: node.origin.clone()?,
            kind: component.name(),
            key: key.map(str::to_owned).or_else(|| match component {
                Component::Button(id)
                | Component::Link(id)
                | Component::Checkbox(id)
                | Component::Switch(id)
                | Component::Tab(id)
                | Component::Radio(id)
                | Component::Toggle(id) => Some(id.clone()),
                _ => None,
            }),
            // Detect replacement without exposing the contents of labels or fields.
            fingerprint: match component {
                Component::Text(text) => Some(format!("{:x}", self.salt.hash_one(text))),
                _ => None,
            },
        })
    }
}

impl Record {
    pub fn wrap(self, element: AnyElement) -> AnyElement {
        // The shield must occlude popups too, including a deferred child view.
        let shield = self.key.as_deref() == Some(self.probe.overlay.borrow().as_str());
        let measured = Measured {
            record: self,
            element,
        }
        .into_any_element();
        if shield {
            gpui::deferred(measured)
                .with_priority(usize::MAX)
                .into_any_element()
        } else {
            measured
        }
    }
}

struct Measured {
    record: Record,
    element: AnyElement,
}

impl IntoElement for Measured {
    type Element = Self;

    fn into_element(self) -> Self::Element {
        self
    }
}

impl gpui::Element for Measured {
    type RequestLayoutState = ();
    type PrepaintState = ();

    fn id(&self) -> Option<gpui::ElementId> {
        None
    }

    fn source_location(&self) -> Option<&'static std::panic::Location<'static>> {
        None
    }

    fn request_layout(
        &mut self,
        _: Option<&gpui::GlobalElementId>,
        _: Option<&gpui::InspectorElementId>,
        window: &mut Window,
        cx: &mut App,
    ) -> (gpui::LayoutId, ()) {
        (self.element.request_layout(window, cx), ())
    }

    fn prepaint(
        &mut self,
        _: Option<&gpui::GlobalElementId>,
        _: Option<&gpui::InspectorElementId>,
        _: Bounds<Pixels>,
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        self.element.prepaint(window, cx);
    }

    fn paint(
        &mut self,
        _: Option<&gpui::GlobalElementId>,
        _: Option<&gpui::InspectorElementId>,
        bounds: Bounds<Pixels>,
        _: &mut (),
        _: &mut (),
        window: &mut Window,
        cx: &mut App,
    ) {
        let r = &self.record;
        let bounds = bounds.intersect(&window.content_mask().bounds);
        let parent = {
            let mut frame = r.probe.frame.borrow_mut();
            // Deferred layers are roots too. Only the outer render starts a frame.
            if frame.rows.len() >= 50000 {
                drop(frame);
                return self.element.paint(window, cx);
            }
            let parent = frame.parent;
            let index = frame.rows.len();
            frame.rows.push(serde_json::json!({
                "parent": parent, "kind": r.kind, "key": r.key, "origin": r.origin,
                "fingerprint": r.fingerprint,
                "x": f32::from(bounds.origin.x), "y": f32::from(bounds.origin.y),
                "w": f32::from(bounds.size.width), "h": f32::from(bounds.size.height),
            }));
            frame.parent = Some(index);
            parent
        };
        self.element.paint(window, cx);
        r.probe.frame.borrow_mut().parent = parent;
    }
}
