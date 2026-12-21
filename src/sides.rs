//! A personal desktop stays on its own home. A device without a home can select a paired host.
//!
//! One is this computer's own ("here", on a desktop), with its brain a child of this program. Each of the others is a
//! computer this device was paired with, reached over its sealed link, with a copy of that computer's app kept in a
//! home of its own. The first paired home is where a pairing has always been (`<own> Client` on a desktop, the home
//! itself on a phone), the next ones are numbered beside it (`<own> Client 2`).
//!
//! Everything a copy of an app reaches is its side's own: the brain, the bus, `localStorage`, `sessionStorage` and its
//! files, through the policy its views are made with (`policy`, `under`). So one computer's app never reads or writes
//! another's data, and a side comes back where the person left it: its `sessionStorage` lives as long as the program.

use std::{
    cell::RefCell,
    collections::HashMap,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Arc, LazyLock, Mutex},
};

use gpui_shell::policy::Policy;

use crate::{brain::Brain, bus::Bus, remote::Pairing};

/// The id of this computer's own side.
pub const HERE: &str = "here";
/// In the own home: the id of the side the window showed last, to open with it again.
const SHOWING: &str = "side";
/// What an older Spaces put in the first paired home while the window showed this computer's own: kept in step, so
/// that version still opens on the right side.
const ASIDE: &str = "aside";
const PAIRING_FILES: [&str; 3] = ["pairing.json", "pairing.link", "pairing.forgotten.json"];

pub struct Side {
    /// `HERE`, or the name of the paired home's folder.
    pub id: String,
    pub home: PathBuf,
    // Local writes may finish after Forget. A different computer must never open their destination.
    pub data: PathBuf,
    pub device: Option<String>,
    /// This computer's own Spaces, not a paired one's.
    pub here: bool,
    pub brain: Arc<Brain>,
    pub bus: Arc<Bus>,
    pub recent: Mutex<Vec<crate::kernel::RecentChat>>,
    /// What this paired computer shows on this device (`shown/<device>` of its brain, `brain/src/shown.ts`):
    /// `[{ space, name, icon }]`, empty until it shows something.
    pub shown: Mutex<serde_json::Value>,
    /// The published copy of this computer's own app, once its brain said where it is.
    live: Mutex<Option<PathBuf>>,
    // Cold notification clicks wait for this side's window, not any other ready copy.
    pending: Mutex<Option<Vec<(String, serde_json::Value)>>>,
    /// The commit of this paired computer's app the copy on this device holds, once mirrored: a look its brain asks
    /// of this window is drawn only from the commit it names (`look/<device>`, `Kernel::follow_device_looks`).
    pub mirrored: Mutex<Option<String>>,
}

impl Side {
    fn new(id: String, home: PathBuf, here: bool) -> Arc<Self> {
        let pairing = (!here).then(|| Pairing::read(&home.join("pairing.json")).ok()).flatten();
        let data = pairing.as_ref().map_or_else(|| home.join("data"), |p| data_home(&home, p));
        let device = pairing.map(|p| p.id);
        let brain = if here { Brain::own(&home) } else { Brain::paired(home.join("pairing.json")) };
        let bus = Arc::<Bus>::default();
        if !here {
            let events = bus.clone();
            brain.on_link(Box::new(move |up| {
                events.post("link".into(), serde_json::json!({"up":up}));
                // Settings on the personal desktop does not subscribe to the paired app's bus.
                if let Some(own) = shown().filter(|side| side.here) {
                    own.bus.post("computers".into(), serde_json::Value::Null);
                }
            }));
        }
        Arc::new(Self { id, home, data, device, here, brain, bus, recent: Mutex::default(), shown: Mutex::new(serde_json::Value::Array(Vec::new())), live: Mutex::new(None), pending: Mutex::new(Some(Vec::new())), mirrored: Mutex::new(None) })
    }

    pub fn navigate(&self, name: &str, value: serde_json::Value) {
        let mut pending = self.pending.lock().unwrap();
        if let Some(queue) = pending.as_mut() {
            if queue.len() < 32 { queue.push((name.into(), value)); }
        } else {
            self.bus.post(name.into(), value);
        }
    }

    pub fn listening(&self) {
        if let Some(queue) = self.pending.lock().unwrap().take() {
            for (name, value) in queue { self.bus.post(name, value); }
        }
    }

    /// A legacy show request can still select a host on a thin client, never replace a personal home.
    pub fn can_open(&self, destination: &Side) -> bool {
        !self.here || destination.here
    }

    /// The copy of its app to load, when there is one: a paired side's is mirrored into its home.
    pub fn live(&self) -> Option<PathBuf> {
        if self.here {
            return self.live.lock().unwrap().clone();
        }
        crate::mirror::current(&self.home)
    }

    /// Where its app's files are read from, loaded or not.
    pub fn files(&self) -> PathBuf {
        self.live().unwrap_or_else(|| self.home.join(if self.here { "live" } else { "mirror/unavailable" }))
    }

    pub fn set_live(&self, live: PathBuf) {
        *self.live.lock().unwrap() = Some(live);
    }

    pub fn pairing(&self) -> PathBuf {
        self.home.join("pairing.json")
    }

    /// Whether it has a pairing to connect with (always, for this computer's own).
    pub fn paired(&self) -> bool {
        self.here || self.pairing().is_file()
    }

    /// What the person knows it by: the paired computer's name, as its link said.
    pub fn name(&self) -> String {
        if self.here {
            return "This computer".to_owned();
        }
        known(&self.home).and_then(|pairing| pairing.name).unwrap_or_else(|| "Another computer".to_owned())
    }

    pub fn shown(&self) -> bool {
        SHOWN.lock().unwrap().as_ref().is_some_and(|shown| std::ptr::eq(shown.as_ref(), self))
    }
}

static SIDES: Mutex<Vec<Arc<Side>>> = Mutex::new(Vec::new());
static SHOWN: Mutex<Option<Arc<Side>>> = Mutex::new(None);

pub fn all() -> Vec<Arc<Side>> {
    SIDES.lock().unwrap().clone()
}

pub fn get(id: &str) -> Option<Arc<Side>> {
    SIDES.lock().unwrap().iter().find(|side| side.id == id).cloned()
}

/// This computer's own side; none on a phone.
pub fn here() -> Option<Arc<Side>> {
    get(HERE)
}

/// The side the window shows.
pub fn shown() -> Option<Arc<Side>> {
    SHOWN.lock().unwrap().clone()
}

/// This computer's own home: `SPACES_HOME` when it is set (a scratch run), else the installed app's or a run's from
/// the repository. On a phone, the app's one home.
pub fn own_home() -> PathBuf {
    if let Some(home) = std::env::var_os("SPACES_HOME") {
        return PathBuf::from(home);
    }
    let name = if crate::brain::resources().is_some() || !crate::DESKTOP { "Spaces" } else { "Spaces-dev" };
    crate::paths::support(name)
}

/// The home of the `n`th paired computer, counting from 1: beside this computer's own on a desktop (`<own> Client`,
/// `<own> Client 2`), the home itself and then `<home> 2` on a phone.
fn paired_home(n: usize) -> PathBuf {
    let own = own_home();
    let name = own.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "Spaces".to_owned());
    let base = if crate::DESKTOP { format!("{name} Client") } else { name };
    if n == 1 && !crate::DESKTOP {
        return own;
    }
    own.with_file_name(if n == 1 { base } else { format!("{base} {n}") })
}

/// The most computers a device is paired with: the folders are looked for by number.
const MOST: usize = 32;

/// Pairing fields are opaque strings, not local file names.
fn data_home(home: &Path, pairing: &Pairing) -> PathBuf {
    let key = pairing.host.as_ref().unwrap_or(&pairing.id);
    let digest = ring::digest::digest(&ring::digest::SHA256, key.as_bytes());
    let name: String = digest.as_ref().iter().map(|b| format!("{b:02x}")).collect();
    home.join("device-data").join(name)
}

fn move_data(from: &Path, to: &Path) -> std::io::Result<()> {
    if from != to && from.is_dir() && !to.exists() {
        std::fs::create_dir_all(to.parent().unwrap())?;
        std::fs::rename(from, to)?;
    }
    Ok(())
}

/// Whether a home holds a pairing, the link the installer was given for one (`pairing.link`, read at start), or the
/// pairing that computer forgot (it asks for a new one).
fn has_pairing(home: &Path) -> bool {
    PAIRING_FILES.iter().any(|file| home.join(file).is_file())
}

/// The pairing a home holds or held, for telling whose it is.
fn known(home: &Path) -> Option<Pairing> {
    Pairing::read(&home.join("pairing.json")).or_else(|_| Pairing::read(&home.join("pairing.forgotten.json"))).ok()
}

/// An installer link is not a credential. Match the destination after loading all the existing
/// pairings, including ones numbered after the slot where the installer put its link.
fn vacant(home: &Path) -> bool {
    ["pairing.json", "pairing.forgotten.json", "data", "device-data", "live", "mirror", "uploads"]
        .iter().all(|file| home.join(file).try_exists().is_ok_and(|exists| !exists))
}

fn id_of(home: &Path) -> String {
    home.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "paired".to_owned())
}

/// The homes this program holds (`home_lock.rs`), for as long as it runs: the system lets them go when it ends.
static HELD: Mutex<Vec<(PathBuf, std::fs::File)>> = Mutex::new(Vec::new());

/// Takes a home for this program; false while another program has it. One it already holds (a computer forgotten
/// and paired again) is its own.
fn hold(home: &Path) -> bool {
    let mut held = HELD.lock().unwrap();
    if held.iter().any(|(one, _)| one == home) {
        return true;
    }
    match crate::home_lock::hold(home) {
        Ok(Some(lock)) => {
            held.push((home.to_owned(), lock));
            true
        }
        Ok(None) => false,
        Err(error) => {
            eprintln!("could not lock {}: {error}; going on without", home.display());
            true
        }
    }
}

/// Finds the sides at start: this computer's own on a desktop, and every paired home. Each home is held for this
/// program (`home_lock.rs`); one another program holds is left out. A desktop with a personal home always
/// opens there. A phone or a paired-only installation without a personal home retains its device selection.
pub fn open() -> anyhow::Result<Arc<Side>> {
    let own = own_home();
    let mut sides = Vec::new();
    if crate::DESKTOP {
        // One window and brain per home: this one leaves a home another window already runs.
        anyhow::ensure!(hold(&own), "Spaces is already open on {}", own.display());
        sides.push(Side::new(HERE.to_owned(), own.clone(), true));
    }
    let mut last = std::fs::read_to_string(own.join(SHOWING)).ok().map(|id| id.trim().to_owned());
    let mut installers = Vec::new();
    let mut unavailable = false;
    for n in 1..=MOST {
        let home = paired_home(n);
        // A phone always has its first side, which says how to pair while it has no pairing.
        let first = n == 1 && !crate::DESKTOP;
        if !first && !has_pairing(&home) {
            continue;
        }
        if crate::DESKTOP && !hold(&home) {
            unavailable = true;
            eprintln!("Spaces is already open on {}: that computer is left out here", home.display());
            continue;
        }
        // Upgrade the local store only for a pairing already kept here, never for a new occupant.
        if let Some(pairing) = known(&home)
            && let Err(error) = move_data(&home.join("data"), &data_home(&home, &pairing))
        {
            // Never mount an empty replacement store. Reserve the existing slot for recovery.
            unavailable = true;
            eprintln!("could not upgrade a paired store; leaving the pairing untouched: {error}");
            continue;
        }
        if home.join("pairing.link").is_file() {
            installers.push(home.join("pairing.link"));
            if known(&home).is_none() { continue; }
        }
        crate::mirror::discard_stages(&home);
        sides.push(Side::new(id_of(&home), home, false));
    }
    // A phone's first side with no pairing is only shown while it is the only one.
    if !crate::DESKTOP && sides.len() > 1 && !has_pairing(&sides[0].home) {
        sides.remove(0);
    }
    // Older client deployments left an installer link or opened a numbered client home before.
    let was_client = !installers.is_empty() || last.as_ref().is_some_and(|id| (1..=MOST).map(paired_home).any(|h| id_of(&h) == *id));
    let client = !crate::DESKTOP || client_only(&own, was_client);
    if !installers.is_empty() {
        *SIDES.lock().unwrap() = sides;
        for link in installers {
            let Ok(text) = std::fs::read_to_string(&link) else { unavailable = true; continue };
            let Some(pairing) = Pairing::from_link(text.trim()) else { unavailable = true; continue };
            match keep(&pairing, link.parent().filter(|home| vacant(home))) {
                Ok((side, _)) => {
                    last = Some(side.id.clone());
                    let _ = std::fs::remove_file(link);
                }
                Err(error) => {
                    unavailable = true;
                    eprintln!("could not keep installer pairing: {error}");
                }
            }
        }
        sides = all();
    }
    // No readable pairing: show pairing setup in a free slot, never a broken store or a new personal brain.
    if client && (unavailable || crate::DESKTOP) && !sides.iter().any(|s| !s.here) {
        let home = (1..=MOST).map(paired_home).find(|h| vacant(h) && !has_pairing(h) && (!crate::DESKTOP || hold(h)))
            .ok_or_else(|| anyhow::anyhow!("No available client store"))?;
        sides.push(Side::new(id_of(&home), home, false));
    }
    // A client-only desktop cannot fall back to a new personal home on disconnect or Forget.
    if client { sides.retain(|side| !side.here); }
    let chosen = initial(&sides, last.as_deref()).ok_or_else(|| anyhow::anyhow!("no Spaces to show"))?;
    *SIDES.lock().unwrap() = sides;
    Ok(chosen)
}

fn has_personal_home(home: &Path) -> bool {
    home.join("app").is_dir() || home.join("brain.sqlite").is_file()
}

/// Pairing credentials alone are not a deployment choice. A real home always takes precedence.
fn client_only(home: &Path, legacy: bool) -> bool {
    if has_personal_home(home) { return false; }
    match std::fs::read_to_string(home.join("desktop-role")) {
        Ok(role) => role.trim() == "client",
        Err(_) => legacy,
    }
}

fn initial(sides: &[Arc<Side>], last: Option<&str>) -> Option<Arc<Side>> {
    sides.iter().find(|s| s.here)
        .or_else(|| sides.iter().find(|s| Some(s.id.as_str()) == last))
        .or_else(|| sides.first()).cloned()
}

/// Says which side the window shows: what the kernel posts goes to its views, script errors to its brain, and the next
/// start opens with it.
pub fn show(side: &Arc<Side>) {
    if let Some(old) = SHOWN.lock().unwrap().replace(side.clone()) && !Arc::ptr_eq(&old, side) {
        *old.pending.lock().unwrap() = Some(Vec::new());
    }
    crate::bus::show(side.bus.clone());
    crate::log::route(Some(side.brain.clone()));
    let own = own_home();
    let _ = std::fs::create_dir_all(&own);
    let _ = std::fs::write(own.join(SHOWING), &side.id);
    if crate::DESKTOP {
        let first = paired_home(1);
        if side.here && has_pairing(&first) {
            let _ = std::fs::write(first.join(ASIDE), "");
        } else {
            let _ = std::fs::remove_file(first.join(ASIDE));
        }
    }
    POLICIES.with_borrow(|policies| {
        if let Some(policy) = policies.get(&side.id) {
            gpui_shell::policy::use_default(policy.clone());
        }
    });
}

/// Addresses are routes, not identities. A legacy credential needs an exact match, not a shared address.
fn same_computer(a: &Pairing, b: &Pairing) -> bool {
    match (&a.host, &b.host) {
        (Some(a), Some(b)) => a == b,
        _ => a.id == b.id && a.key == b.key,
    }
}

/// Keeps a pairing: one of a computer already known replaces that side's, any other gets a side of its own (a phone's
/// first side while it has no pairing, else the next free home). Returns the side, and whether it is new.
pub fn add(pairing: &Pairing) -> anyhow::Result<(Arc<Side>, bool)> {
    keep(pairing, None)
}

fn keep(pairing: &Pairing, installer: Option<&Path>) -> anyhow::Result<(Arc<Side>, bool)> {
    let sides = all();
    let paired: Vec<&Arc<Side>> = sides.iter().filter(|side| !side.here).collect();
    let found = paired.iter()
        .find(|side| pairing.host.is_some() && known(&side.home).is_some_and(|old| old.host == pairing.host))
        .or_else(|| paired.iter().find(|side| known(&side.home).is_some_and(|known| same_computer(&known, pairing))))
        .or_else(|| paired.iter().find(|side| !has_pairing(&side.home)))
        .map(|side| (*side).clone());
    if let Some(side) = &found && !side.brain.closed() && !side.brain.forgotten()
        && Pairing::read(&side.pairing()).is_ok_and(|old| old.id == pairing.id && old.key == pairing.key) {
        return Ok((side.clone(), false));
    }
    let home = if let Some(side) = &found {
        side.home.clone()
    } else if let Some(home) = installer {
        home.to_owned()
    } else {
        let home = (1..=MOST).map(paired_home).find(|home| vacant(home) && !has_pairing(home) && !sides.iter().any(|side| side.home == *home))
            .ok_or_else(|| anyhow::anyhow!("too many paired computers"))?;
        anyhow::ensure!(!crate::DESKTOP || hold(&home), "Spaces is already open on {}", home.display());
        clear(&home)?;
        home
    };
    // Do not disable the running client if the new credential cannot be saved. A legacy data
    // directory is moved only for the same credential, and restored if persistence fails.
    let prior = known(&home);
    let migration = prior.as_ref().map(|old| (data_home(&home, old), data_home(&home, pairing)))
        .filter(|(from, to)| from != to && from.is_dir() && !to.exists());
    if let Some((from, to)) = &migration { move_data(from, to)?; }
    if let Err(error) = pairing.write(&home.join("pairing.json")) {
        if let Some((from, to)) = &migration { move_data(to, from)?; }
        return Err(error);
    }
    if let Some(old) = &found { retire(old); }
    let _ = std::fs::remove_file(home.join("pairing.forgotten.json"));
    // Only the caller consumes its own installer link. This slot may contain a different pending one.
    let side = Side::new(id_of(&home), home, false);
    let mut list = SIDES.lock().unwrap();
    if let Some(slot) = list.iter_mut().find(|one| one.id == side.id) { *slot = side.clone(); }
    else { list.push(side.clone()); }
    Ok((side, true))
}

/// Takes out of a paired home what was a computer's: its pairing, the copy of its app and uploads, what its app
/// stored. A phone's first home is the app's own, with its log, so the folder itself stays.
fn clear(home: &Path) -> std::io::Result<()> {
    for file in PAIRING_FILES.iter().chain([&ASIDE, &".mirror.json"]) {
        if let Err(e) = std::fs::remove_file(home.join(file)) && e.kind() != std::io::ErrorKind::NotFound { return Err(e); }
    }
    for folder in ["live", "uploads", "data", "device-data", "opened", "mirror"] {
        if let Err(e) = std::fs::remove_dir_all(home.join(folder)) && e.kind() != std::io::ErrorKind::NotFound { return Err(e); }
    }
    Ok(())
}

fn retire(side: &Side) {
    crate::mirror::retire(&side.brain);
    crate::theme::retire(side);
    POLICIES.with_borrow_mut(|policies| policies.remove(&side.id));
}

/// Even the last slot is retired. Its unpaired replacement owns none of its in-memory state.
pub fn forget(side: &Arc<Side>) -> anyhow::Result<()> {
    if side.here { return Ok(()); }
    retire(side);
    clear(&side.home)?;
    let mut list = SIDES.lock().unwrap();
    list.retain(|one| !Arc::ptr_eq(one, side));
    if list.is_empty() {
        list.push(Side::new(side.id.clone(), side.home.clone(), false));
    }
    Ok(())
}

thread_local! {
    /// The policy each side's views are made with, as it is after that side's last load.
    static POLICIES: RefCell<HashMap<String, Rc<Policy>>> = RefCell::new(HashMap::new());
}

/// The policy of a side: its own `brain`, `host`, `bus` and `native` modules, its own storage, and its own files.
fn policy(side: &Arc<Side>) -> Rc<Policy> {
    POLICIES.with_borrow_mut(|policies| {
        policies
            .entry(side.id.clone())
            .or_insert_with(|| {
                let mut policy = Policy::new().with_storage_path(side.data.join("store.json")).with_asset_prefix(prefix(&side.id));
                let modules = [
                    crate::module::module(Some(side.brain.clone())),
                    crate::theme::module(Some(side.clone())),
                    crate::bus::module(side.bus.clone()),
                    crate::native::module(),
                    crate::media::module(),
                ];
                for module in modules {
                    policy = policy.with_host_module(module).expect("the kernel's modules have names of their own");
                }
                Rc::new(policy)
            })
            .clone()
    })
}

/// Runs `work` with a side's policy as the one new views are made with (loading its app, mounting a view of it), and
/// puts the shown side's back after. What `work` granted (`gpui_shell::set_capabilities`) stays the side's.
pub fn under<R>(side: &Arc<Side>, work: impl FnOnce() -> R) -> R {
    gpui_shell::policy::use_default(policy(side));
    // What its scripts report while they load is its brain's to hear.
    let before = crate::log::route(Some(side.brain.clone()));
    let result = work();
    crate::log::route(before);
    POLICIES.with_borrow_mut(|policies| policies.insert(side.id.clone(), gpui_shell::policy::default()));
    if let Some(shown) = shown().filter(|shown| shown.id != side.id) {
        gpui_shell::policy::use_default(policy(&shown));
    }
    result
}

/// What a side's scripts' file paths start with, so the window's asset source knows whose file is asked for.
fn prefix(id: &str) -> String {
    format!("@{id}/")
}

/// The side a path of the asset source is of, and the path within its files. A path with no side is the shown one's.
pub fn of_path(path: &str) -> (Option<Arc<Side>>, &str) {
    if let Some(rest) = path.strip_prefix('@')
        && let Some((id, file)) = rest.split_once('/')
    {
        return (get(id), file);
    }
    (shown(), path)
}

/// What scripts, menus and links ask of the window about its sides; the kernel answers (`Kernel::asked`).
pub enum Ask {
    Show(String),
    PhoneChats(bool),
    Forget(String),
    /// A pairing to keep, and whether to ask the person first (a link opened from outside can come from anyone).
    Connect(Pairing, bool),
    /// The pairing whose link is on the clipboard.
    Clipboard,
    /// A phone's camera, for a new computer's code.
    Scan,
}

pub static ASKS: LazyLock<(async_channel::Sender<Ask>, async_channel::Receiver<Ask>)> = LazyLock::new(async_channel::unbounded);

pub fn ask(ask: Ask) {
    let _ = ASKS.0.try_send(ask);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairing(id: &str, hosts: &[&str], port: u16) -> Pairing {
        Pairing { port, hosts: hosts.iter().map(|host| (*host).to_owned()).collect(), id: id.to_owned(), key: String::new(), name: None, host: None }
    }

    #[test]
    fn a_personal_home_precedes_old_selections_but_a_paired_only_client_stays_a_client() {
        let root = std::env::temp_dir().join(format!("spaces-first-{}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let here = Side::new(HERE.into(), root.join("own"), true);
        let one = Side::new("one".into(), root.join("first"), false);
        let two = Side::new("two".into(), root.join("second"), false);
        let all = [here.clone(), one, two];
        assert_eq!(initial(&all[..1], None).unwrap().id, HERE);
        std::fs::create_dir(&all[1].home).unwrap();
        std::fs::write(all[1].home.join(ASIDE), "").unwrap();
        assert!(!client_only(&here.home, false));
        assert_eq!(initial(&all, None).unwrap().id, HERE);
        assert!(client_only(&here.home, true));
        std::fs::create_dir(&here.home).unwrap();
        std::fs::write(here.home.join("desktop-role"), "personal").unwrap();
        assert!(!client_only(&here.home, true));
        std::fs::write(here.home.join("desktop-role"), "client").unwrap();
        assert!(client_only(&here.home, false));
        assert_eq!(initial(&all[1..], Some(HERE)).unwrap().id, "one");
        assert_eq!(initial(&all[1..], Some("two")).unwrap().id, "two");
        assert!(!here.brain.awake());
        assert!(!here.can_open(&all[1]));
        assert!(all[1].can_open(&all[2]));
        std::fs::create_dir_all(here.home.join("app")).unwrap();
        assert!(!client_only(&here.home, true));
        for last in [None, Some("one"), Some("two"), Some("removed")] {
            assert_eq!(initial(&all, last).unwrap().id, HERE);
        }
        assert_eq!(initial(&all[1..], Some("two")).unwrap().id, "two");
        assert_eq!(initial(&all[1..2], None).unwrap().id, "one");
        for side in &all[1..] { retire(side); }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(target_vendor = "apple")]
    #[test]
    fn a_cold_click_waits_for_its_own_listener_once() {
        let here = Side::new(HERE.into(), PathBuf::new(), true);
        let other = Side::new("other".into(), PathBuf::new(), true);
        here.navigate("visit", serde_json::json!({"chat":7}));
        other.listening();
        assert_eq!(here.pending.lock().unwrap().as_ref().unwrap().len(), 1);
        here.listening();
        here.listening();
        assert!(here.pending.lock().unwrap().is_none());
    }

    #[test]
    fn a_new_link_of_a_known_computer_is_told_from_another_computers() {
        let kept = pairing("a", &["10.0.0.2", "mac.local"], 47823);
        assert!(!same_computer(&kept, &pairing("b", &["mac.local"], 47823)), "an address is not an identity");
        let mut replacement = pairing("a", &["mac.local"], 47823);
        replacement.key = "different".into();
        assert!(!same_computer(&kept, &replacement));
        assert!(same_computer(&kept, &pairing("a", &["10.9.9.9"], 47823)), "the same device id");
        assert!(!same_computer(&kept, &pairing("b", &["10.0.0.3"], 47823)), "another computer");
        assert!(!same_computer(&kept, &pairing("b", &["10.0.0.2"], 47900)), "another Spaces on the same computer");
    }

    #[test]
    fn host_identity_wins_over_the_route() {
        let mut a = pairing("device-a", &["studio.local"], 10);
        a.host = Some("host-a".into());
        let mut b = pairing("device-b", &["studio.local"], 10);
        b.host = Some("host-b".into());
        assert!(!same_computer(&a, &b));
        b.host = None;
        assert!(!same_computer(&a, &b));
        b.host.clone_from(&a.host);
        b.hosts.clear();
        assert!(same_computer(&a, &b));
    }

    #[test]
    fn a_reused_slot_cannot_read_a_late_local_write_of_another_computer() {
        let home = Path::new("slot");
        let mut a = pairing("device-a", &[], 10);
        let mut b = pairing("device-b", &[], 10);
        a.host = Some("first".into());
        b.host = Some("second".into());
        assert_ne!(data_home(home,&a),data_home(home,&b));
        b.host = a.host.clone();
        assert_eq!(data_home(home,&a),data_home(home,&b));
    }

    #[test]
    fn forgetting_the_only_side_retires_its_queue_bus_and_policy() {
        let home = std::env::temp_dir().join(format!("spaces-forget-side-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&home);
        let side = Side::new(id_of(&home),home.clone(),false); // no pairing; no socket can be opened
        SIDES.lock().unwrap().push(side.clone());
        let old = Rc::new(Policy::new());
        POLICIES.with_borrow_mut(|policies| policies.insert(side.id.clone(), old.clone()));
        std::fs::create_dir_all(home.join("data")).unwrap();
        std::fs::write(home.join("data/store.json"), "old choices").unwrap();
        let queued = side.brain.call("data.add", serde_json::Value::Null);
        forget(&side).unwrap();
        let replacement = get(&side.id).unwrap();
        assert!(side.brain.closed() && pollster::block_on(queued).is_err());
        assert!(!Arc::ptr_eq(&side.brain, &replacement.brain));
        assert!(!Arc::ptr_eq(&side.bus, &replacement.bus));
        assert!(POLICIES.with_borrow(|p| !p.contains_key(&side.id)));
        assert!(!home.join("data/store.json").exists());
        retire(&replacement);
        SIDES.lock().unwrap().retain(|s| !Arc::ptr_eq(s,&replacement));
        std::fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn a_path_names_its_side() {
        assert_eq!(of_path("@Spaces Client 2/assets/logo.png").1, "assets/logo.png");
        assert_eq!(of_path("icons/x.svg").1, "icons/x.svg");
        assert_eq!(of_path("@nothing").1, "@nothing");
    }
}
