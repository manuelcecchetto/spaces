//! The brain: a Node process running Pi Durable, reached in JSON lines over its stdio.
//!
//! Every exchange is a request with one response. What changes over time (the chat, the list of spaces, a data value)
//! is read with a `watch` request the brain answers when the value moves, so nothing is pushed and a caller that went
//! away simply never reads its answer.

use std::{
    collections::{HashMap, VecDeque},
    future::Future,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Condvar, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};

use serde_json::{Value, json};

type Reply = Result<Value, String>;

/// A value of a topic (`Brain::watch`): its revision, and whether a new brain answered, counting revisions anew.
pub struct Watched {
    pub rev: u64,
    pub value: Value,
    pub again: bool,
}
type Pending = Arc<Mutex<HashMap<u64, async_channel::Sender<Reply>>>>;

/// This computer’s own brain: stdin, a local socket, or the requests waiting for its process to start.
enum Link {
    Up(Box<dyn Write + Send>),
    Waiting(Vec<u8>),
    /// No brain will answer again: one reached over a socket that closed, or one that kept stopping (`supervised`).
    Down,
}

impl Write for Link {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        match self {
            Link::Up(stream) => stream.write(bytes),
            Link::Waiting(buffer) => {
                buffer.extend_from_slice(bytes);
                Ok(bytes.len())
            }
            Link::Down => Err(std::io::ErrorKind::BrokenPipe.into()),
        }
    }

    fn flush(&mut self) -> std::io::Result<()> {
        match self {
            Link::Up(stream) => stream.flush(),
            Link::Waiting(_) | Link::Down => Ok(()),
        }
    }
}

const OFFLINE_WAIT: std::time::Duration = std::time::Duration::from_secs(10);
const LOST: &str = "the connection was lost";
const UNREACHABLE: &str = "the Mac is not reachable";
type Instant = std::time::Instant;
type Waiter = async_channel::Sender<Reply>;
type LinkNotice = dyn Fn(bool) + Send + Sync;

struct Request {
    id: u64,
    method: String,
    params: Value,
}

impl Request {
    fn watch(&self) -> bool {
        self.method == "watch" || self.method.ends_with(".watch")
            || (self.method == "through.call" && self.params["method"] == "watch")
    }

    fn place_or_active(&self) -> Option<usize> {
        match self.method.as_str() {
            "host.active" => Some(0),
            "ui.emit" if self.params["name"] == "here" => Some(1),
            _ => None,
        }
    }

    fn write(&self, out: &mut dyn Write) -> std::io::Result<()> {
        #[derive(serde::Serialize)]
        struct Frame<'a> { id: u64, method: &'a str, params: &'a Value }
        serde_json::to_writer(&mut *out, &Frame { id: self.id, method: &self.method, params: &self.params })?;
        out.write_all(b"\n")?;
        out.flush()
    }
}

struct Queued { request: Request, reply: Waiter, deadline: Option<Instant> }

/// The mutex protects admission and ownership, never a socket write. A request has one owner: the
/// unsent FIFO (with its waiter), or this generation's attempted map (waiter only), never both.
#[derive(Default)]
struct Outbox {
    generation: u64,
    // Dropping this wakes the single follower waiting for a host upgrade.
    through_wait: Option<async_channel::Sender<()>>,
    retired: bool,
    paused: bool,
    socket: Option<Arc<std::net::TcpStream>>,
    writer: Option<Box<dyn Write + Send>>,
    queue: VecDeque<Queued>,
    attempted: HashMap<u64, Waiter>,
    presence: [Option<Value>; 2],
    replay: VecDeque<Request>,
}

impl Outbox {
    fn enqueue(&mut self, request: Request, reply: Waiter, now: Instant) {
        if self.retired {
            let _ = reply.try_send(Err("the pairing was forgotten".into()));
            return;
        }
        if request.method == "through.call" && self.socket.is_none() {
            let _ = reply.try_send(Err(LOST.into()));
            return;
        }
        if let Some(slot) = request.place_or_active() { self.presence[slot] = Some(request.params.clone()); }
        let deadline = (!self.paused && self.socket.is_none() && !request.watch()).then(|| now + OFFLINE_WAIT);
        self.queue.push_back(Queued { request, reply, deadline });
    }

    fn expire(&mut self, now: Instant) {
        self.queue.retain(|q| {
            if q.deadline.is_some_and(|d| d <= now) {
                let _ = q.reply.try_send(Err(UNREACHABLE.into()));
                false
            } else { true }
        });
    }

    fn attach(&mut self, socket: Arc<std::net::TcpStream>, writer: Box<dyn Write + Send>) {
        self.expire(Instant::now()); // reconnect and the timeout worker may wake together
        self.socket = Some(socket);
        self.writer = Some(writer);
        for (i, method) in ["host.active", "ui.emit"].into_iter().enumerate() {
            if let Some(params) = &self.presence[i] {
                self.replay.push_back(Request { id: 0, method: method.into(), params: params.clone() });
            }
        }
        for q in &mut self.queue {
            q.deadline = None;
            // Old offline place reports must not undo the snapshot before a dependent request.
            if let Some(i) = q.request.place_or_active() { q.request.params = self.presence[i].clone().unwrap(); }
        }
    }

    fn next(&mut self) -> Option<Request> {
        if let Some(report) = self.replay.pop_front() { return Some(report); }
        let q = self.queue.pop_front()?;
        self.attempted.insert(q.request.id, q.reply);
        Some(q.request)
    }

    fn disconnect(&mut self) {
        self.generation += 1;
        self.through_wait = None;
        self.socket = None;
        self.writer = None;
        self.replay.clear();
        for (_, reply) in self.attempted.drain() { let _ = reply.try_send(Err(LOST.into())); }
        let deadline = Instant::now() + OFFLINE_WAIT;
        self.queue.retain(|q| {
            if q.request.method != "through.call" { return true; }
            let _ = q.reply.try_send(Err(LOST.into()));
            false
        });
        for q in &mut self.queue { if !q.request.watch() { q.deadline.get_or_insert(deadline); } }
    }

    fn retire(&mut self) {
        self.retired = true;
        self.disconnect();
        self.presence = Default::default();
        for q in self.queue.drain(..) { let _ = q.reply.try_send(Err("the pairing was forgotten".into())); }
    }
}

#[derive(Default)]
struct Paired {
    state: Mutex<Outbox>,
    wake: Condvar,
    notice: Mutex<Option<Arc<LinkNotice>>>,
}

impl Paired {
    fn notify(&self, up: bool) {
        let notice = self.notice.lock().unwrap().clone();
        if let Some(notice) = notice { notice(up); }
    }

    fn retire(&self) {
        let mut state = self.state.lock().unwrap();
        let socket = state.socket.take();
        state.retire();
        self.wake.notify_all();
        drop(state);
        if let Some(socket) = socket { crate::remote::hang_up(&socket); }
    }

    /// One writer for the life of this pairing. Between sessions it also wakes at the earliest
    /// offline deadline, even when DNS or the handshake is still blocked on the link thread.
    fn write_loop(&self) {
        let mut s = self.state.lock().unwrap();
        loop {
            if s.retired { return; }
            if s.paused {
                s = self.wake.wait(s).unwrap();
                continue;
            }
            if s.writer.is_some() && let Some(request) = s.next() {
                let generation = s.generation;
                let mut writer = s.writer.take().unwrap();
                let socket = s.socket.clone().unwrap();
                drop(s);
                let result = request.write(&mut *writer);
                s = self.state.lock().unwrap();
                if s.generation != generation { continue; }
                if result.is_ok() { s.writer = Some(writer); }
                else {
                    s.disconnect();
                    drop(s);
                    crate::remote::hang_up(&socket); // wake the reader so it reconnects
                    s = self.state.lock().unwrap();
                }
                continue;
            }
            if s.socket.is_none() {
                s.expire(Instant::now());
                if let Some(deadline) = s.queue.iter().filter_map(|q| q.deadline).min() {
                    s = self.wake.wait_timeout(s, deadline.saturating_duration_since(Instant::now())).unwrap().0;
                    continue;
                }
            }
            s = self.wake.wait(s).unwrap();
        }
    }
}

pub struct Brain {
    stdin: Mutex<Link>,
    pending: Pending,
    next: AtomicU64,
    /// The brain this window started; none when it reached one already running (`SPACES_BRAIN_SOCK`).
    child: Mutex<Option<Child>>,
    /// A phone's Mac said it does not know this phone any more (`remote.rs`): the window asks to pair it again.
    forgotten: std::sync::atomic::AtomicBool,
    /// The last of each `KEPT` request, sent again to a brain started after the first (`supervised`).
    kept: Mutex<HashMap<&'static str, Value>>,
    /// The brain of another computer, reached over a pairing (`paired`), not this computer's own.
    away: bool,
    paired: Arc<Paired>,
    // A passed-on space has no credential or socket here. Its route never follows a later selection.
    through: Option<(Arc<Brain>, String)>,
    online: std::sync::atomic::AtomicBool,
    /// Its pairing was forgotten (`close`): the connection ends and is not made again.
    closed: std::sync::atomic::AtomicBool,
    /// The port of this computer's server for that computer's pages, once one was asked for (`pages_proxy.rs`).
    pub proxy: std::sync::OnceLock<u16>,
    /// How many of the app's files the copy being brought up to date has fetched, and of how many (`mirror.rs`).
    pub fetched: std::sync::atomic::AtomicUsize,
    pub wanted: std::sync::atomic::AtomicUsize,
    /// This computer's own brain: the home it runs on, and whether it was started (`wake`).
    home: Option<PathBuf>,
    awake: std::sync::atomic::AtomicBool,
}

/// What the window tells the brain once and the brain keeps: a new brain is told again.
const KEPT: [&str; 2] = ["host.window", "host.notifier"];

/// What the installed app carries beside its program: the bundle's `Contents/Resources` on a Mac
/// (`scripts/bundle.sh`), the folder of `Spaces.exe` on Windows (`scripts/windows/package.ps1`) or of `spaces` on Linux
/// (`scripts/linux/package.sh`), when it holds the
/// brain. A binary run from `target/` has none, and uses the repository and the `node` on the PATH.
pub fn resources() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    #[cfg(windows)]
    let resources = exe.parent()?.to_path_buf();
    // On Linux the installed folder holds the program beside its brain, as on Windows (`scripts/linux/package.sh`).
    #[cfg(all(unix, not(target_vendor = "apple")))]
    let resources = exe.canonicalize().ok()?.parent()?.to_path_buf();
    #[cfg(target_vendor = "apple")]
    let resources = exe.canonicalize().ok()?.parent().filter(|dir| dir.ends_with("Contents/MacOS"))?.parent()?.join("Resources");
    resources.join("brain").is_dir().then_some(resources)
}

/// The directory of the brain's sources: in the bundle, or in the repository. A binary run from `target/<profile>/`
/// finds the repository two folders up, so no path of the machine it was built on is compiled in.
fn brain_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("SPACES_BRAIN_DIR") {
        return PathBuf::from(dir);
    }
    if let Some(resources) = resources() {
        return resources.join("brain");
    }
    let exe = std::env::current_exe().and_then(|exe| crate::paths::real(&exe)).unwrap_or_default();
    exe.ancestors().nth(3).map(|repository| repository.join("brain")).unwrap_or_else(|| PathBuf::from("brain"))
}

/// The Node that runs the brain: the bundle's own, or `node` from the PATH.
fn node() -> std::ffi::OsString {
    if let Some(node) = std::env::var_os("SPACES_NODE") {
        return node;
    }
    match resources() {
        Some(resources) => resources.join(if cfg!(windows) { "node.exe" } else { "node" }).into_os_string(),
        None => "node".into(),
    }
}

impl Brain {
    fn new(link: Link, child: Option<Child>, away: bool) -> Self {
        Self {
            stdin: Mutex::new(link),
            pending: Arc::default(),
            next: AtomicU64::new(1),
            child: Mutex::new(child),
            forgotten: false.into(),
            kept: Mutex::default(),
            away,
            paired: Arc::default(),
            through: None,
            online: false.into(),
            closed: false.into(),
            proxy: std::sync::OnceLock::new(),
            fetched: 0.into(),
            wanted: 0.into(),
            home: None,
            awake: false.into(),
        }
    }

    /// This computer's own brain on the state in `home`, not started yet: requests wait until `wake` starts it. A
    /// window that opens on another computer's Spaces starts its own only when its own Spaces was used before, or
    /// when the person first shows it (`sides.rs`).
    pub fn own(home: &Path) -> Arc<Self> {
        let mut brain = Self::new(Link::Waiting(Vec::new()), None, false);
        brain.home = Some(home.to_owned());
        Arc::new(brain)
    }

    /// Starts the own brain, once, or reaches the one already serving `SPACES_BRAIN_SOCK`. The home is held by the
    /// window before (`kernel::run`, `home_lock.rs`). What was asked while it slept is sent to it.
    pub fn wake(self: &Arc<Self>) -> anyhow::Result<()> {
        let Some(home) = self.home.clone() else { return Ok(()) };
        if self.awake.swap(true, Ordering::Relaxed) {
            return Ok(());
        }
        #[cfg(unix)]
        {
            // A scratch window on a brain already running; or a brain an older Spaces left running on this home
            // while its window showed another computer's (it switched by starting a second app): this window takes it
            // up over its socket instead of starting a second one, and holds it.
            let asked = std::env::var_os("SPACES_BRAIN_SOCK").map(PathBuf::from);
            let stayed = asked.is_none();
            let path = asked.clone().unwrap_or_else(|| home.join("brain.sock"));
            match std::os::unix::net::UnixStream::connect(&path) {
                Ok(stream) => {
                    let reader = stream.try_clone()?;
                    self.attach(Box::new(stream));
                    self.over(Box::new(reader))?;
                    if stayed {
                        drop(self.call("brain.hold", json!({ "pid": std::process::id() })));
                        eprintln!("took up the brain that stayed on {}", home.display());
                    }
                    return Ok(());
                }
                Err(error) if asked.is_some() => anyhow::bail!("could not reach the brain at {path:?}: {error}"),
                Err(_) => {}
            }
        }
        let (child, stdin, stdout) = start(&home)?;
        self.attach(Box::new(stdin));
        *self.child.lock().unwrap() = Some(child);
        self.supervised(home, stdout);
        Ok(())
    }

    /// Requests go to `stdin` from now on, after what was asked while there was nowhere to send it.
    fn attach(&self, mut stdin: Box<dyn Write + Send>) {
        let mut link = self.stdin.lock().unwrap();
        if let Link::Waiting(buffer) = &*link {
            let _ = stdin.write_all(buffer);
        }
        let _ = stdin.flush();
        *link = Link::Up(stdin);
    }

    /// The brain this window started, started again when it ends while the window still runs: after a storage error
    /// (it exits with `STORAGE_FAILED`, `brain/src/main.ts`) or a crash. Requests made meanwhile wait for the new one;
    /// the ones waiting for an answer fail, and the views follow their topics again (`seed/lib/brain.js`). A brain
    /// that keeps ending is left stopped after `RESTARTS` starts within `RESTART_WINDOW`, and one that found another
    /// brain on its home (`ANOTHER`) is not started again.
    fn supervised(self: &Arc<Self>, home: PathBuf, stdout: std::process::ChildStdout) {
        let pending = self.pending.clone();
        let weak = Arc::downgrade(self);
        let spawned = std::thread::Builder::new().name("brain-replies".into()).spawn(move || {
            let mut stdout = stdout;
            let mut starts: Vec<std::time::Instant> = Vec::new();
            loop {
                read_replies(Box::new(stdout), &pending, &|_| {});
                // The window is closing: its brain was asked to stop.
                let Some(brain) = weak.upgrade() else {
                    pending.lock().unwrap().clear();
                    return;
                };
                // Waiting before the calls left unanswered fail, so the ones made again wait for the next brain.
                *brain.stdin.lock().unwrap() = Link::Waiting(Vec::new());
                pending.lock().unwrap().clear();
                let status = brain.child.lock().unwrap().take().map(|mut child| ended(&mut child));
                drop(brain);
                match &status {
                    Some(Ok(status)) => eprintln!("the brain stopped ({status})"),
                    Some(Err(error)) => eprintln!("the brain stopped ({error})"),
                    None => eprintln!("the brain stopped"),
                }
                let give_up = |why: &str| {
                    eprintln!("{why}");
                    if let Some(brain) = weak.upgrade() {
                        *brain.stdin.lock().unwrap() = Link::Down;
                    }
                    pending.lock().unwrap().clear();
                };
                if matches!(&status, Some(Ok(status)) if status.code() == Some(ANOTHER)) {
                    give_up("another brain serves this home");
                    return;
                }
                // An end the window did not ask for is a crash: kept for a report (`crash.rs`).
                match &status {
                    Some(Ok(status)) if !status.success() => crate::crash::brain_stopped(&status.to_string()),
                    Some(Err(error)) => crate::crash::brain_stopped(&error.to_string()),
                    _ => {}
                }
                let now = std::time::Instant::now();
                starts.retain(|at| now.duration_since(*at) < RESTART_WINDOW);
                if starts.len() >= RESTARTS {
                    give_up(&format!("the brain stopped {RESTARTS} times within {} s; it is not started again", RESTART_WINDOW.as_secs()));
                    return;
                }
                starts.push(now);
                std::thread::sleep(std::time::Duration::from_secs(starts.len() as u64));
                let Some(brain) = weak.upgrade() else { return };
                match start(&home) {
                    Ok((child, stdin, next)) => {
                        let mut link = brain.stdin.lock().unwrap();
                        let mut stdin: Box<dyn Write + Send> = Box::new(stdin);
                        // What the window told the brain before it, then what was asked while no brain ran. Nobody waits
                        // for the answers to the first: they have no caller.
                        let kept = brain.kept.lock().unwrap();
                        for (method, params) in kept.iter() {
                            let id = brain.next.fetch_add(1, Ordering::Relaxed);
                            let _ = writeln!(stdin, "{}", json!({ "id": id, "method": method, "params": params }));
                        }
                        if let Link::Waiting(buffer) = &*link {
                            let _ = stdin.write_all(buffer);
                        }
                        drop(kept);
                        let _ = stdin.flush();
                        *link = Link::Up(stdin);
                        *brain.child.lock().unwrap() = Some(child);
                        stdout = next;
                        eprintln!("the brain started again");
                    }
                    Err(error) => {
                        drop(brain);
                        give_up(&format!("{error:#}"));
                        return;
                    }
                }
            }
        });
        if let Err(error) = spawned {
            eprintln!("could not follow the brain: {error}");
        }
    }

    /// Reads the answers of a brain reached over a socket, which is not this window's to start again.
    #[cfg(unix)]
    fn over(self: &Arc<Self>, stdout: Box<dyn std::io::Read + Send>) -> anyhow::Result<()> {
        let replies = self.pending.clone();
        let weak = Arc::downgrade(self);
        std::thread::Builder::new().name("brain-replies".into()).spawn(move || {
            read_replies(stdout, &replies, &|_| {});
            if let Some(brain) = weak.upgrade() {
                *brain.stdin.lock().unwrap() = Link::Down;
            }
            replies.lock().unwrap().clear();
        })?;
        Ok(())
    }

    /// Reach the paired computer in the background. Only a verified session can take requests.
    pub fn paired() -> Arc<Self> {
        Arc::new(Self::new(Link::Down, None, true))
    }

    pub fn through(owner: Arc<Brain>, computer: String) -> Arc<Self> {
        let mut brain = Self::new(Link::Down, None, true);
        brain.through = Some((owner, computer));
        Arc::new(brain)
    }

    pub fn passed(&self) -> bool { self.through.is_some() }

    pub fn set_online(&self, online: bool) {
        if self.online.swap(online, Ordering::Relaxed) != online { self.paired.notify(online); }
    }

    /// Only the selected phone pairing dials. Keep the others' buses, storage and unsent work intact.
    pub fn pause(&self) {
        let mut state = self.paired.state.lock().unwrap();
        state.paused = true;
        let socket = state.socket.take();
        state.disconnect();
        for q in &mut state.queue { q.deadline = None; }
        drop(state);
        if let Some(socket) = socket { crate::remote::hang_up(&socket); }
    }

    /// Returns true once, when the kernel should start this pairing's followers.
    pub fn connect(self: &Arc<Self>, pairing: PathBuf) -> bool {
        let link = self.paired.clone();
        if self.awake.swap(true, Ordering::Relaxed) {
            let mut state = link.state.lock().unwrap();
            state.paused = false;
            for q in &mut state.queue {
                if !q.request.watch() { q.deadline = Some(Instant::now() + OFFLINE_WAIT); }
            }
            link.wake.notify_all();
            return false;
        }
        let writer = link.clone();
        std::thread::spawn(move || writer.write_loop());
        let weak = Arc::downgrade(self);
        std::thread::spawn(move || {
            let mut failures = 0u32;
            loop {
                let generation = {
                    let mut state = link.state.lock().unwrap();
                    while state.paused && !state.retired { state = link.wake.wait(state).unwrap(); }
                    if state.retired { return; }
                    state.generation
                };
                let Ok(paired) = crate::remote::Pairing::read(&pairing) else {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    continue;
                };
                let dial = link.clone();
                match crate::remote::connect(&paired, move || {
                    let state = dial.state.lock().unwrap();
                    !state.paused && !state.retired && state.generation == generation
                }) {
                    Ok((sealed, opened, socket)) => {
                        let socket = Arc::new(socket);
                        {
                            let mut state = link.state.lock().unwrap();
                            if state.paused || state.generation != generation { continue; }
                            state.attach(socket.clone(), Box::new(sealed));
                            link.wake.notify_one();
                        }
                        if let Some(brain) = weak.upgrade() { brain.forgotten.store(false, Ordering::Relaxed); }
                        link.notify(true);
                        crate::log::step("connected to a paired computer");
                        failures = 0;
                        let revoked = paired_replies(Box::new(opened), &link, |msg| crate::remote::moved(&pairing, &paired.id, msg));
                        crate::remote::hang_up(&socket);
                        if revoked && crate::remote::set_aside(&pairing, &paired.id) {
                            if let Some(brain) = weak.upgrade() {
                                brain.forgotten.store(true, Ordering::Relaxed);
                                brain.retire();
                            }
                        } else {
                            let mut state = link.state.lock().unwrap();
                            if state.generation == generation { state.disconnect(); }
                            link.wake.notify_one();
                        }
                        link.notify(false);
                    }
                    Err(error) => {
                        // A matching plaintext refusal can invite re-pairing but is not proof of revocation.
                        // Keep the pairing and try again: only a sealed notice sets it aside.
                        if error.is::<crate::remote::Forgotten>() && let Some(brain) = weak.upgrade()
                            && link.state.lock().unwrap().generation == generation {
                            brain.forgotten.store(true, Ordering::Relaxed);
                        }
                        if failures % 10 == 0 { eprintln!("could not reach the Mac: {error:#}"); }
                        failures = failures.saturating_add(1);
                    }
                }
                std::thread::sleep(std::time::Duration::from_secs(failures.clamp(1, 2) as u64));
            }
        });
        true
    }

    /// No brain will answer again (`Link::Down`): the window says so instead of waiting.
    pub fn gone(&self) -> bool {
        if self.away { self.paired.state.lock().unwrap().retired } else { matches!(*self.stdin.lock().unwrap(), Link::Down) }
    }

    /// The next value of a topic after `rev`, through a brain that stopped and started again: a wait the stopped
    /// one left unanswered is asked of the next one from the start, and comes back marked `again`, its revisions
    /// counting from there. `None` once no brain will answer.
    pub async fn watch(&self, topic: &str, rev: u64) -> Option<Watched> {
        let mut rev = rev;
        let mut again = false;
        loop {
            match self.call("watch", json!({ "topic": topic, "rev": rev })).await {
                Ok(value) => return Some(Watched { rev: value["rev"].as_u64().unwrap_or(rev), value: value["value"].clone(), again }),
                Err(_) if self.gone() => return None,
                Err(_) => {
                    rev = 0;
                    again = true;
                }
            }
        }
    }

    /// The brain of another computer, not this one's own: that computer answers the agent's pictures and its
    /// notifications, and its files are not this computer's.
    pub fn away(&self) -> bool {
        self.away
    }

    /// Whether requests reach a brain now: a paired computer's that is connected, or this computer's while it runs.
    pub fn connected(&self) -> bool {
        if let Some((owner, _)) = &self.through {
            return !self.closed() && self.online.load(Ordering::Relaxed) && owner.connected();
        }
        if self.away { self.paired.state.lock().unwrap().socket.is_some() } else { matches!(*self.stdin.lock().unwrap(), Link::Up(_)) }
    }

    /// Ends the connection to the paired computer, if there is one: it is made again at once, reading the pairing
    /// anew. After a new pairing, and when a phone comes back from sleep with a connection that may have died.
    pub fn drop_link(&self) {
        let mut state = self.paired.state.lock().unwrap();
        if let Some(socket) = state.socket.clone() {
            drop(state);
            crate::remote::hang_up(&socket);
        } else { state.generation += 1; } // do not install an in-progress dial for an old pairing
    }

    /// Older hosts answer an unknown topic with null. Do not poll them, or retire the follower:
    /// the next connection (including a fast restart) may have the new topic.
    pub async fn through_snapshot(&self, topic: &str, rev: u64) -> Reply {
        loop {
            let generation = self.paired.state.lock().unwrap().generation;
            let next = self.call("watch", json!({"topic": topic, "rev": rev})).await?;
            if !next["value"].is_null() { return Ok(next); }
            if rev != 0 { return Ok(json!({"value":[], "rev":0})); }
            let (wake, disconnected) = async_channel::bounded(1);
            {
                let mut state = self.paired.state.lock().unwrap();
                if state.generation != generation || state.retired { continue; }
                state.through_wait = Some(wake);
            }
            let _ = disconnected.recv().await;
        }
    }

    /// The disk outbox owns retries. A timed-out call must not also survive in the link queue.
    pub fn delivery(&self, method: &str, params: Value, limit: std::time::Duration) -> Reply {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (reply, answer) = async_channel::bounded(1);
        let mut state = self.paired.state.lock().unwrap();
        if state.paused || state.socket.is_none() { return Err(LOST.into()); }
        state.enqueue(Request { id, method: method.into(), params }, reply, Instant::now());
        drop(state);
        self.paired.wake.notify_one();
        pollster::block_on(futures_lite::future::or(async {
            answer.recv().await.unwrap_or_else(|_| Err(LOST.into()))
        }, async {
            async_io::Timer::after(limit).await;
            let mut state = self.paired.state.lock().unwrap();
            state.queue.retain(|q| q.request.id != id);
            state.attempted.remove(&id);
            Err("the computer did not answer in time".into())
        }))
    }

    pub fn on_link(&self, callback: Box<LinkNotice>) {
        *self.paired.notice.lock().unwrap() = Some(Arc::from(callback));
    }

    pub fn retire(&self) {
        self.closed.store(true, Ordering::Relaxed);
        self.paired.retire();
    }

    /// Ends the connection for good: the pairing was forgotten. Every call waiting fails, and `gone` is true.
    pub fn close(&self) {
        self.retire();
        *self.stdin.lock().unwrap() = Link::Down;
        self.pending.lock().unwrap().clear();
    }

    /// A started brain or a pairing currently in use, including a temporary loss of the link.
    pub fn awake(&self) -> bool {
        self.awake.load(Ordering::Relaxed) && !self.paired.state.lock().unwrap().paused
    }

    pub fn closed(&self) -> bool {
        self.closed.load(Ordering::Relaxed)
    }

    /// A phone's Mac does not know this phone any more, until it is paired again.
    pub fn forgotten(&self) -> bool {
        self.forgotten.load(Ordering::Relaxed)
    }

    /// Sends one request. The future resolves with the brain's answer, on any thread.
    pub fn call(&self, method: &str, params: Value) -> impl Future<Output = Reply> + Send + 'static + use<> {
        let (reply, answer) = async_channel::bounded(1);
        let sent = if let Some((owner, computer)) = &self.through {
            // Never spool an embedded view's requests across withdrawal or a change of computer.
            if self.closed() || !self.online.load(Ordering::Relaxed) {
                let _ = reply.try_send(Err("The shared computer is unavailable.".into()));
                Ok(())
            } else {
                owner.send("through.call", json!({"computer": computer, "method": method, "params": params}), reply)
            }
        } else {
            self.send(method, params, reply)
        };
        async move {
            sent.map_err(|error| format!("the brain is not running: {error}"))?;
            answer.recv().await.unwrap_or_else(|_| Err("the brain stopped".into()))
        }
    }

    fn send(&self, method: &str, params: Value, reply: Waiter) -> std::io::Result<()> {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        if self.away {
            let request = Request { id, method: method.into(), params };
            self.paired.state.lock().unwrap().enqueue(request, reply, Instant::now());
            self.paired.wake.notify_one();
            Ok(())
        } else {
            if let Some(kept) = KEPT.iter().find(|kept| **kept == method) {
                self.kept.lock().unwrap().insert(kept, params.clone());
            }
            self.pending.lock().unwrap().insert(id, reply);
            let line = json!({ "id": id, "method": method, "params": params }).to_string();
            let mut stdin = self.stdin.lock().unwrap();
            let result = writeln!(stdin, "{line}").and_then(|()| stdin.flush());
            if result.is_err() { self.pending.lock().unwrap().remove(&id); }
            result
        }
    }
}

/// How many times a brain that keeps ending is started again within `RESTART_WINDOW`.
const RESTARTS: usize = 5;
const RESTART_WINDOW: std::time::Duration = std::time::Duration::from_secs(300);
/// The exit code of a brain that found another one serving its home (`brain/src/main.ts`).
const ANOTHER: i32 = 3;

/// Starts the brain on `home`. In an installed app what it writes to stderr goes to `~/Library/Logs/Spaces/brain.log`
/// (the previous one kept as `brain.1.log` once it passes 10 MB): opened from the Dock the app has no terminal, and
/// without the log a brain that fails says why to nobody.
fn start(home: &Path) -> anyhow::Result<(Child, std::process::ChildStdin, std::process::ChildStdout)> {
    let node = node();
    let mut command = Command::new(&node);
    command
        .arg(brain_dir().join("src").join("main.ts"))
        .env("SPACES_HOST_EXE", std::env::current_exe()?)
        .env("SPACES_HOME", home)
        .env("SPACES_VERSION", env!("CARGO_PKG_VERSION"))
        // Node's compiled code is kept in the home and read back at the next start: the brain's modules and pi's are
        // otherwise compiled anew each time. Set here, not in the brain, so the modules `main.ts` imports before its
        // first line runs are kept too; the brain takes it out of its environment at once
        // (`brain/src/compile-cache.ts`), so the commands it runs do not inherit it.
        .env("NODE_COMPILE_CACHE", home.join("cache").join("node"));
    if let Some(dir) = crate::crash::dir() {
        command.env("SPACES_CRASH_DIR", dir);
    }
    let mut stderr = Stdio::inherit();
    // Opened from Finder or the Dock, the app has launchd's bare environment, not the person's: the brain reads
    // their login shell's, so the agent finds their tools and the providers their keys (`brain/src/shell.ts`).
    if let Some(resources) = resources() {
        command.env("SPACES_LOGIN_ENV", "1");
        // The git the bundle carries, for a Mac without one (`brain/src/git.ts`, `scripts/git.sh`).
        let git = resources.join("git");
        if git.join("bin").join(if cfg!(windows) { "git.exe" } else { "git" }).is_file() {
            command.env("SPACES_GIT", git);
        }
        // Tools the agent's shell reaches for that a Mac does not have, such as ripgrep, put last on the PATH.
        let bin = resources.join("bin");
        if bin.is_dir() {
            command.env("SPACES_BIN", bin);
        }
        if let Some(log) = brain_log() {
            stderr = Stdio::from(log);
        }
    }
    // No console window for the brain on Windows: the app is a window, not a terminal program.
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(stderr)
        .spawn()
        .map_err(|error| anyhow::anyhow!("could not start the brain with {node:?}: {error}"))?;
    let stdin = child.stdin.take().expect("stdin was piped");
    let stdout = child.stdout.take().expect("stdout was piped");
    Ok((child, stdin, stdout))
}

/// `brain.log` in the app's logs (`paths::logs`), opened to append, after a line that says which start this is.
fn brain_log() -> Option<std::fs::File> {
    let logs = crate::paths::logs()?;
    std::fs::create_dir_all(&logs).ok()?;
    let path = logs.join("brain.log");
    if std::fs::metadata(&path).is_ok_and(|meta| meta.len() > 10 * 1024 * 1024) {
        let _ = std::fs::rename(&path, logs.join("brain.1.log"));
    }
    let mut log = std::fs::OpenOptions::new().create(true).append(true).open(&path).ok()?;
    let at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let _ = writeln!(log, "--- brain of Spaces {} starting, unix time {at}", env!("CARGO_PKG_VERSION"));
    Some(log)
}

/// How a brain whose output ended went: it exits soon after; one that does not within two seconds is stopped.
fn ended(child: &mut Child) -> std::io::Result<std::process::ExitStatus> {
    for _ in 0..20 {
        if let Some(status) = child.try_wait()? {
            return Ok(status);
        }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    let _ = child.kill();
    child.wait()
}

/// Read until EOF or the handler ends the session (a sealed revocation).
fn messages(stdout: Box<dyn std::io::Read + Send>, mut receive: impl FnMut(Value) -> bool) {
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            eprintln!("the brain wrote a line that is not JSON");
            continue;
        };
        if !receive(message) { break; }
    }
}

/// Only called with an authenticated reader. A revocation ends this session immediately, not after EOF.
fn paired_replies(reader: Box<dyn std::io::Read + Send>, link: &Paired, moved: impl Fn(&Value)) -> bool {
    let mut revoked = false;
    messages(reader, |message| {
        if let Some(id) = message["id"].as_u64() {
            if let Some(reply) = link.state.lock().unwrap().attempted.remove(&id) { deliver(reply, &message); }
        } else if message["forgotten"] == true {
            revoked = true;
            return false;
        } else { moved(&message); }
        true
    });
    revoked
}

fn deliver(reply: Waiter, message: &Value) {
    let result = match message.get("error").and_then(Value::as_str) {
        Some(error) => Err(error.to_owned()),
        None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
    };
    let _ = reply.try_send(result);
}

fn read_replies(stdout: Box<dyn std::io::Read + Send>, replies: &Pending, unasked: &dyn Fn(&Value)) {
    messages(stdout, |message| {
        if let Some(id) = message["id"].as_u64() {
            if let Some(reply) = replies.lock().unwrap().remove(&id) { deliver(reply, &message); }
        } else { unasked(&message); }
        true
    });
}

impl Drop for Brain {
    fn drop(&mut self) {
        if self.away { self.paired.retire(); }
        // Closing stdin asks the brain to close its storage and exit; the kill covers one that does not.
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[cfg(test)]
mod paired_tests {
    use super::*;
    use std::{net::{TcpListener, TcpStream}, sync::mpsc, time::Duration};

    fn enqueue(s: &mut Outbox, id: u64, method: &str, params: Value, now: Instant) -> async_channel::Receiver<Reply> {
        let (reply, answer) = async_channel::bounded(1);
        s.enqueue(Request { id, method: method.into(), params }, reply, now);
        answer
    }

    fn socket() -> Arc<TcpStream> {
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        Arc::new(TcpStream::connect(listener.local_addr().unwrap()).unwrap())
    }

    #[test]
    fn phone_delivery_deadline_does_not_leave_a_late_write() {
        let brain = Brain::paired();
        brain.paired.state.lock().unwrap().attach(socket(), Box::new(std::io::sink()));
        let result = brain.delivery("data.add", json!({}), Duration::from_millis(10));
        assert!(result.unwrap_err().contains("in time"));
        assert!(brain.paired.state.lock().unwrap().next().is_none());
    }

    #[test]
    fn phone_through_resumes_after_an_old_session() {
        let brain = Brain::paired();
        brain.paired.state.lock().unwrap().attach(socket(), Box::new(std::io::sink()));
        let mut watch = std::pin::pin!(brain.through_snapshot("through/phone", 0));
        let mut cx = std::task::Context::from_waker(std::task::Waker::noop());
        assert!(watch.as_mut().poll(&mut cx).is_pending());
        let answer = |rows| {
            let mut state = brain.paired.state.lock().unwrap();
            let request = state.next().unwrap();
            assert_eq!(request.params["rev"], 0);
            deliver(state.attempted.remove(&request.id).unwrap(), &json!({"result":{"rev":0,"value":rows}}));
        };
        answer(Value::Null);
        assert!(watch.as_mut().poll(&mut cx).is_pending());
        {
            let mut state = brain.paired.state.lock().unwrap();
            assert!(state.next().is_none());
            state.disconnect();
            state.attach(socket(), Box::new(std::io::sink()));
        }
        assert!(watch.as_mut().poll(&mut cx).is_pending());
        answer(json!([]));
        assert_eq!(pollster::block_on(watch).unwrap()["value"], json!([]));
    }

    #[test]
    fn a_paused_pairing_keeps_unsent_requests_on_its_own_queue() {
        let first = Brain::paired();
        let other = Brain::paired();
        first.paired.state.lock().unwrap().attach(socket(), Box::new(std::io::sink()));
        let queued = first.call("data.add", json!({"key":"desk/list"}));
        first.pause();
        assert!(!first.connected());
        let mut s = first.paired.state.lock().unwrap();
        s.expire(Instant::now() + OFFLINE_WAIT);
        let paused = s.paused;
        let remaining = s.queue.len();
        s.paused = false;
        s.attach(socket(), Box::new(std::io::sink()));
        let request = s.next();
        if let Some(request) = &request {
            deliver(s.attempted.remove(&request.id).unwrap(), &json!({"result":true}));
        }
        drop(s);
        assert!(paused && remaining == 1);
        assert!(other.paired.state.lock().unwrap().queue.is_empty());
        assert_eq!(request.unwrap().params["key"], "desk/list");
        assert_eq!(pollster::block_on(queued), Ok(json!(true)));
    }

    #[cfg(unix)]
    #[test]
    fn a_passed_space_uses_only_its_route_for_the_mirror_and_data_until_withdrawn() {
        use base64::Engine;
        use crate::sides::{Side, pass_on};
        let root = std::env::temp_dir().join(format!("spaces-passed-{}", std::process::id()));
        let (client, mut server) = std::os::unix::net::UnixStream::pair().unwrap();
        let owner = Side::test_owner(&root);
        owner.brain.attach(Box::new(client.try_clone().unwrap()));
        owner.brain.over(Box::new(client)).unwrap();
        let stand_in = std::thread::spawn(move || {
            server.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let files = [("main.js", "window"), ("spaces/list/main.js", "list")];
            let list: Vec<_> = files.iter().map(|(name, body)| {
                let hash = ring::digest::digest(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY, body.as_bytes());
                let stamp = hash.as_ref()[..6].iter().fold(0u64, |v, b| (v << 8) | u64::from(*b));
                json!([name, body.len(), stamp])
            }).collect();
            for line in BufReader::new(server.try_clone().unwrap()).lines() {
                let call: Value = serde_json::from_str(&line.unwrap()).unwrap();
                let mut reply = json!({"id":call["id"]});
                if call["method"] == "watch" && call["params"]["topic"] == "through/phone" {
                    reply["result"] = json!({"rev":1,"value":[{"computer":"a/b","name":"Desk","online":true,"spaces":[{"space":"list"}]}]});
                } else {
                    assert_eq!(call["method"], "through.call");
                    let route = &call["params"];
                    assert_eq!(route["computer"], "a/b");
                    let args = &route["params"];
                    match route["method"].as_str().unwrap() {
                        "watch" if args["topic"] == "app" => reply["result"] = json!({"rev":1,"value":{"commit":"first"}}),
                        "remote.files" if args["root"] == "live" => reply["result"] = json!({"files":list}),
                        "remote.file" => {
                            let (_, body) = files.iter().find(|(name, _)| args["path"] == *name).unwrap();
                            reply["result"] = json!(base64::engine::general_purpose::STANDARD.encode(body));
                        }
                        "data.get" if args["key"] == "list/items" => reply["result"] = json!([42]),
                        "data.commit" => reply["error"] = json!("stale revision"),
                        method => panic!("unexpected method {method}"),
                    }
                }
                writeln!(server, "{reply}").unwrap();
                if reply["error"].is_string() { break; }
            }
        });
        pollster::block_on(async {
            let snapshot = owner.brain.call("watch", json!({"topic":"through/phone","rev":0})).await.unwrap();
            let side = pass_on(&owner, &snapshot["value"]).pop().unwrap();
            assert!(side.home.starts_with(owner.data.join("through")) && !side.id.contains('/'));
            assert_eq!(side.name(), "Desk");
            let brain = &side.brain;
            let app = brain.call("watch", json!({"topic":"app","rev":0})).await.unwrap();
            assert!(crate::mirror::app(brain.clone(), side.home.clone(), app).await.unwrap());
            assert_eq!(std::fs::read_to_string(side.live().unwrap().join("spaces/list/main.js")).unwrap(), "list");
            assert_eq!(brain.call("data.get", json!({"key":"list/items"})).await, Ok(json!([42])));
            let mut rows = snapshot["value"].clone();
            rows[0]["online"] = json!(false);
            assert!(pass_on(&owner, &rows).is_empty());
            assert!(brain.call("data.get", Value::Null).await.is_err());
            assert!(pass_on(&owner, &snapshot["value"]).is_empty());
            assert_eq!(brain.call("data.commit", json!({})).await.unwrap_err(), "stale revision");
            pass_on(&owner, &json!([]));
            assert!(brain.closed());
            assert!(brain.call("data.get", Value::Null).await.is_err());
        });
        stand_in.join().unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn disconnect_detaches_only_attempted_requests() {
        let mut s = Outbox::default();
        let now = Instant::now();
        let acked = enqueue(&mut s, 1, "data.add", Value::Null, now);
        let uncertain = enqueue(&mut s, 2, "data.add", Value::Null, now);
        let unsent = enqueue(&mut s, 3, "data.add", Value::Null, now);
        s.attach(socket(), Box::new(std::io::sink()));
        assert_eq!(s.next().unwrap().id, 1);
        deliver(s.attempted.remove(&1).unwrap(), &json!({"result":true}));
        assert_eq!(s.next().unwrap().id, 2);
        s.disconnect();
        let fresh = enqueue(&mut s, 4, "watch", Value::Null, now);
        assert_eq!(acked.try_recv().unwrap(), Ok(json!(true)));
        assert_eq!(uncertain.try_recv().unwrap(), Err(LOST.into()));
        assert!(unsent.is_empty() && fresh.is_empty());
        s.attach(socket(), Box::new(std::io::sink()));
        assert_eq!(s.next().unwrap().id, 3);
        assert_eq!(s.next().unwrap().id, 4);
        assert!(s.next().is_none());
    }

    #[test]
    fn offline_deadlines_skip_watches_and_cut_requests_before_attach() {
        let mut s = Outbox::default();
        let start = Instant::now() - OFFLINE_WAIT;
        let send = enqueue(&mut s, 1, "chat.send", Value::Null, start);
        let watching = enqueue(&mut s, 2, "watch", Value::Null, start);
        let chat = enqueue(&mut s, 3, "chat.watch", Value::Null, start);
        s.expire(start + OFFLINE_WAIT - Duration::from_millis(1));
        assert!(send.is_empty());
        s.attach(socket(), Box::new(std::io::sink()));
        assert_eq!(send.try_recv().unwrap(), Err(UNREACHABLE.into()));
        assert_eq!([s.next().unwrap().id, s.next().unwrap().id], [2,3]);
        assert!(s.next().is_none());
        assert!(watching.is_empty() && chat.is_empty());
    }

    #[test]
    fn reconnect_replays_latest_presence_before_work_and_retire_forgets_it() {
        let mut s = Outbox::default();
        let now = Instant::now();
        let old = enqueue(&mut s, 1, "ui.emit", json!({"name":"here","value":"A"}), now);
        let work = enqueue(&mut s, 2, "chat.send", Value::Null, now);
        let _ = enqueue(&mut s, 3, "ui.emit", json!({"name":"here","value":"B"}), now);
        let _ = enqueue(&mut s, 4, "host.active", json!({"active":false}), now);
        let _ = enqueue(&mut s, 5, "ui.emit", json!({"name":"other"}), now);
        s.attach(socket(), Box::new(std::io::sink()));
        assert_eq!(s.next().unwrap().params, json!({"active":false}));
        assert_eq!(s.next().unwrap().params, json!({"name":"here","value":"B"}));
        let first = s.next().unwrap();
        assert_eq!((first.id, &first.params["value"]), (1, &json!("B")));
        s.retire();
        assert!(old.try_recv().unwrap().is_err() && work.try_recv().unwrap().is_err());
        assert!(s.presence.iter().all(Option::is_none));
        assert!(s.queue.is_empty() && s.attempted.is_empty() && s.replay.is_empty());
        assert!(enqueue(&mut s, 6, "watch", Value::Null, now).try_recv().unwrap().is_err());
    }

    #[test]
    fn admission_and_retirement_do_not_wait_for_a_stalled_writer() {
        // A blocked flush, without depending on the machine's TCP buffer size or speed.
        struct Stalled(mpsc::SyncSender<()>, mpsc::Receiver<()>);
        impl Write for Stalled {
            fn write(&mut self, data: &[u8]) -> std::io::Result<usize> { Ok(data.len()) }
            fn flush(&mut self) -> std::io::Result<()> {
                self.0.send(()).unwrap();
                self.1.recv_timeout(Duration::from_secs(3)).expect("the caller was blocked by the writer");
                Err(std::io::ErrorKind::BrokenPipe.into())
            }
        }
        let brain = Brain::new(Link::Down, None, true);
        let (entered, waiting) = mpsc::sync_channel(1);
        let (release, stall) = mpsc::channel();
        brain.paired.state.lock().unwrap().attach(socket(), Box::new(Stalled(entered, stall)));
        let worker = brain.paired.clone();
        let writer = std::thread::spawn(move || worker.write_loop());
        let upload = brain.call("files.receive", Value::Null);
        waiting.recv_timeout(Duration::from_secs(3)).unwrap();
        let after = brain.call("data.add", Value::Null);
        brain.retire();
        assert!(pollster::block_on(after).is_err());
        assert_eq!(pollster::block_on(upload), Err(LOST.into()));
        release.send(()).unwrap();
        writer.join().unwrap();
    }

    #[test]
    fn idle_offline_worker_expires_work_without_another_call_or_reconnect() {
        let link = Arc::new(Paired::default());
        let answer = enqueue(&mut link.state.lock().unwrap(), 1, "chat.send", Value::Null,
            Instant::now() - OFFLINE_WAIT + Duration::from_millis(40));
        let worker = link.clone();
        let timer = std::thread::spawn(move || worker.write_loop());
        let (sent, received) = mpsc::channel();
        std::thread::spawn(move || { let _ = sent.send(answer.recv_blocking()); });
        let result = received.recv_timeout(Duration::from_secs(2));
        link.retire();
        timer.join().unwrap();
        assert_eq!(result.unwrap().unwrap(), Err(UNREACHABLE.into()));
    }

    #[test]
    fn an_acknowledged_place_and_focus_are_restored_even_with_no_new_calls() {
        let mut s = Outbox::default();
        s.attach(socket(), Box::new(std::io::sink()));
        let now = Instant::now();
        for (i, method, params) in [(1, "host.active", json!({"active":true})),
            (2, "ui.emit", json!({"name":"here","value":"page"})), (3, "ui.emit", json!({"name":"other"}))] {
            let answer = enqueue(&mut s, i, method, params, now);
            let request = s.next().unwrap();
            deliver(s.attempted.remove(&request.id).unwrap(), &json!({"result":true}));
            assert!(answer.try_recv().unwrap().is_ok());
        }
        s.disconnect();
        s.attach(socket(), Box::new(std::io::sink()));
        assert_eq!(s.next().unwrap().params, json!({"active":true}));
        assert_eq!(s.next().unwrap().params, json!({"name":"here","value":"page"}));
        assert!(s.next().is_none());
    }

    #[test]
    fn sealed_revocation_stops_reading_at_the_notice() {
        let lines = b"{\"forgotten\":true}\n{\"hosts\":[\"ignored\"]}\n";
        assert!(paired_replies(Box::new(&lines[..]), &Paired::default(), |_| panic!("read past revocation")));
    }
}
