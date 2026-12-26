//! One space of another computer, drawn in this window's sheet (`SpaceFromState` / `SpaceFrom`).
//!
//! A paired computer's published app is mirrored into its side's home (`mirror.rs`). This loads one of its files, a
//! space's `main.js`, into a runtime of its own, under that computer's policy (`sides::under`): its views read and
//! write that computer's brain, data and theme, never this one's. The view is placed where the script puts the
//! element, so the space sits beside this computer's own spaces without the window switching to the other computer.
//!
//! The source filters its mirror and page requests according to the spaces shared with this device.

use std::{cell::RefCell, path::Path, rc::Rc, sync::Arc};

use anyhow::{Context as _, anyhow};
use gpui_shell::{
    ArgumentDescriptor, ArgumentSchema, ComponentArgument, ComponentDescriptor, ComponentMaterializer, ComponentPayload,
    ComponentRegistry, ConstructorDescriptor, FrozenComponentRegistry, MaterializeRequest, RegistryError, ScriptView,
    ShellRuntime, StateDescriptor,
    gpui::{self, AppContext as _, Entity, IntoElement as _, ParentElement as _, Refineable as _, Styled as _},
    plugin::PluginManifest,
};

thread_local! {
    /// The catalog every runtime is made with, this element's included: set once it is frozen.
    static CATALOG: RefCell<Option<FrozenComponentRegistry>> = const { RefCell::new(None) };
}

pub fn set_catalog(components: &FrozenComponentRegistry) {
    CATALOG.with_borrow_mut(|catalog| *catalog = Some(components.clone()));
}

/// Where the space is drawn: empty until it has started, then its view, or what stopped it.
struct Slot {
    side: String,
    entry: String,
    view: Option<Entity<ScriptView>>,
    problem: Option<String>,
    _runtime: Option<Rc<ShellRuntime>>,
}

thread_local! {
    /// Every slot drawn now, to start again when its computer publishes a new copy.
    static SLOTS: RefCell<Vec<gpui::WeakEntity<Slot>>> = const { RefCell::new(Vec::new()) };
}

/// A paired computer's new copy has arrived: each of its spaces shown here starts again from it. What was drawn stays
/// until the new one has started, and stays if the new one does not start.
pub fn arrived(side: &Arc<crate::sides::Side>, window: &mut gpui::Window, cx: &mut gpui::App) {
    let slots: Vec<_> = SLOTS.with_borrow_mut(|slots| {
        slots.retain(|slot| slot.upgrade().is_some());
        slots.iter().filter_map(|slot| slot.upgrade()).collect()
    });
    let mine: Vec<_> = slots.into_iter().filter(|slot| slot.read(cx).side == side.id).collect();
    for slot in mine {
        start(slot, window, cx);
    }
}

fn start(slot: Entity<Slot>, window: &mut gpui::Window, cx: &mut gpui::App) {
    let (side_id, entry) = { let s = slot.read(cx); (s.side.clone(), s.entry.clone()) };
    let started = find(&side_id, &entry)
        .and_then(|(side, live)| {
            let components = CATALOG.with_borrow(|catalog| catalog.clone()).ok_or_else(|| anyhow!("not ready"))?;
            let runtime = ShellRuntime::new_isolated_with_components(components).context("starting a script runtime")?;
            mount(&side, &runtime, &live, &entry, window, cx).map(|view| (view, runtime))
        });
    slot.update(cx, |slot, cx| {
        match started {
            Ok((view, runtime)) => { slot.view = Some(view); slot._runtime = Some(runtime); slot.problem = None; }
            Err(error) if slot.view.is_none() => slot.problem = Some(format!("{error:#}")),
            Err(error) => eprintln!("{}: {entry} kept its last copy: {error:#}", slot.side),
        }
        cx.notify();
    });
}

impl gpui::Render for Slot {
    fn render(&mut self, _window: &mut gpui::Window, _cx: &mut gpui::Context<Self>) -> impl gpui::IntoElement {
        let slot = gpui::div().size_full();
        match (&self.view, &self.problem) {
            (Some(view), _) => slot.child(view.clone()),
            (None, Some(problem)) => slot.p(gpui::px(20.)).child(problem.clone()),
            (None, None) => slot,
        }
    }
}

/// The slot the script keeps: the space lives as long as the script keeps the state.
struct Embedded {
    slot: Entity<Slot>,
}

/// The script asks while its own call holds the window, and a space starting then cannot make its fields: what is
/// checked is checked at once, and the space starts just after, in its slot.
fn open(side_id: &str, entry: &str, window: &mut gpui::Window, cx: &mut gpui::App) -> anyhow::Result<Embedded> {
    // A row can arrive before its files. Keep the slot registered so arrived() retries
    // the mount once the mirror is ready, instead of caching an error in the viewer.
    check(side_id, entry)?;
    let slot = cx.new(|_| Slot { side: side_id.to_owned(), entry: entry.to_owned(), view: None, problem: None, _runtime: None });
    SLOTS.with_borrow_mut(|slots| slots.push(slot.downgrade()));
    // Weak: a space closed before it starts is not started at all.
    let target = slot.downgrade();
    window.defer(cx, move |window, cx| if let Some(target) = target.upgrade() { start(target, window, cx) });
    Ok(Embedded { slot })
}

fn find(side_id: &str, entry: &str) -> anyhow::Result<(Arc<crate::sides::Side>, std::path::PathBuf)> {
    let side = check(side_id, entry)?;
    let live = side.live().ok_or_else(|| anyhow!("Waiting for {}…", side.name()))?;
    anyhow::ensure!(live.join(entry).is_file(), "{} has no `{entry}`", side.name());
    Ok((side, live))
}

fn check(side_id: &str, entry: &str) -> anyhow::Result<Arc<crate::sides::Side>> {
    let side = crate::sides::source(side_id).ok_or_else(|| anyhow!("no paired computer `{side_id}`"))?;
    anyhow::ensure!(!side.here, "`{side_id}` is this computer: its spaces are shown directly");
    anyhow::ensure!(crate::native::entry_is_plain(entry), "`{entry}` is not a file of an app");
    if side.brain.passed() {
        anyhow::ensure!(side.shown.lock().unwrap().as_array().into_iter().flatten().any(|row| {
            row["space"].as_str().is_some_and(|space| entry == format!("spaces/{space}/main.js"))
        }), "This space is no longer shared.");
    }
    Ok(side)
}

fn mount(side: &Arc<crate::sides::Side>, runtime: &Rc<ShellRuntime>, live: &Path, entry: &str, window: &mut gpui::Window, cx: &mut gpui::App) -> anyhow::Result<Entity<ScriptView>> {
    let manifest = PluginManifest::read(live).map_err(|error| anyhow!("{error}"))?;
    crate::sides::under(side, || {
        gpui_shell::set_capabilities(manifest.capabilities(live, &side.data));
        let application = runtime.load_application(live, entry).with_context(|| format!("loading {entry}"))?;
        runtime.mount_application(&application, window, cx).with_context(|| format!("starting {entry}"))
    })
}

struct Materializer;
impl ComponentMaterializer for Materializer {
    fn materialize(&self, mut request: MaterializeRequest<'_>) -> anyhow::Result<gpui::AnyElement> {
        let argument = request
            .payload()
            .downcast_ref::<ComponentArgument>()
            .ok_or_else(|| anyhow!("SpaceFrom received an incompatible payload"))?
            .clone();
        anyhow::ensure!(request.children_len() == 0, "SpaceFrom does not accept children");
        let slot = request.with_state::<Embedded, _>(&argument, |state| state.slot.clone())?;
        let mut container = gpui::div().child(slot);
        container.style().refine(&request.take_style());
        Ok(container.into_any_element())
    }
}

pub fn register(registry: &mut ComponentRegistry) -> Result<(), RegistryError> {
    registry.register_state(
        StateDescriptor::new(
            "SpaceFromState",
            "SpaceFromState",
            vec![ArgumentDescriptor::new("side", ArgumentSchema::String), ArgumentDescriptor::new("entry", ArgumentSchema::String)],
            |args, window, cx| match args {
                [ComponentArgument::String(side), ComponentArgument::String(entry)] => {
                    open(side, entry, window, cx).map(|state| Box::new(state) as _).map_err(|error| format!("{error:#}"))
                }
                _ => Err("SpaceFromState expects a paired computer's id and a file of its app".into()),
            },
        )
        .with_documentation("A view of another paired computer's app (`host.spaces()` gives the ids), loaded from its copy and run under that computer: its brain, data and look."),
    )?;
    registry.register(
        ComponentDescriptor::new("SpaceFrom", Arc::new(Materializer))
            .with_constructors(vec![ConstructorDescriptor::new(
                "SpaceFrom",
                vec![ArgumentDescriptor::new("state", ArgumentSchema::Entity("SpaceFromState"))],
                |args| match args {
                    [argument @ ComponentArgument::Entity { .. }] => Ok(ComponentPayload::new(argument.clone())),
                    _ => Err("SpaceFrom expects one SpaceFromState".into()),
                },
            )])
            .with_documentation("Places a SpaceFromState's view in the layout. Shell style sizes it; children are rejected."),
    )?;
    Ok(())
}
