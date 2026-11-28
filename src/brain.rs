//! The brain: a Node process running Pi Durable, reached in JSON lines over its stdio.
//!
//! Every exchange is a request with one response. What changes over time (the chat, the list of spaces, a data value)
//! is read with a `watch` request the brain answers when the value moves, so nothing is pushed and a caller that went
//! away simply never reads its answer.

use std::{
    collections::HashMap,
    future::Future,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        Arc, Mutex,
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

/// Where requests are written: the brain's stdin or socket, or, on a phone that has not reached its Mac yet, a
/// buffer sent as soon as it has.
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
    /// The connection to that computer while there is one, so a new pairing can end it (`drop_link`).
    link: Mutex<Option<std::net::TcpStream>>,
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
            link: Mutex::new(None),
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

    /// A phone's brain, on the Mac it was paired with: reached in the background, so the window opens at once (iOS
    /// stops an app that keeps its main thread while a scene connects), and reached again whenever the connection is
    /// lost, as when the phone leaves the network or sleeps. Requests made meanwhile are sent once it is up; the
    /// ones waiting for an answer when it went down fail. The pairing is read anew for each attempt: a phone not
    /// paired yet waits for it (the window says how, `kernel.rs`), and one paired again reaches the new Mac the next
    /// time it connects. The Mac says where it is at each connection, and the pairing keeps that (`remote::moved`), so
    /// a phone follows the Mac to a new address. A Mac that answers twice in a row that it does not know this phone forgot it: the pairing is
    /// set aside (`pairing.forgotten.json`) and the window asks for a new one. Twice, so a Mac that went away in the
    /// middle of an answer does not undo a pairing.
    ///
    /// A window keeps one of these for each computer it is paired with (`sides.rs`), connected whether or not it is
    /// the one shown. `close` ends it for good, when its pairing is forgotten.
    pub fn paired(pairing: PathBuf) -> Arc<Self> {
        let brain = Arc::new(Self::new(Link::Waiting(Vec::new()), None, true));
        let pending = brain.pending.clone();
        let weak = Arc::downgrade(&brain);
        let spawned = std::thread::Builder::new().name("brain-link".into()).spawn(move || {
            let mut failures = 0u32;
            let mut refusals = 0u32;
            // Whether the pairing was forgotten: no brain answers again (`Link::Down`), and this thread ends.
            let closed = || match weak.upgrade() {
                Some(brain) if brain.closed() => {
                    *brain.stdin.lock().unwrap() = Link::Down;
                    brain.pending.lock().unwrap().clear();
                    true
                }
                Some(_) => false,
                None => true,
            };
            loop {
                if closed() {
                    return;
                }
                let Ok(paired) = crate::remote::Pairing::read(&pairing) else {
                    std::thread::sleep(std::time::Duration::from_millis(500));
                    continue;
                };
                match crate::remote::connect(&paired) {
                    Ok((mut sealed, opened, stream)) => {
                        let Some(brain) = weak.upgrade() else { return };
                        *brain.link.lock().unwrap() = stream;
                        if brain.closed() {
                            continue;
                        }
                        {
                            let mut link = brain.stdin.lock().unwrap();
                            if let Link::Waiting(buffer) = &*link
                                && sealed.write_all(buffer).and_then(|()| sealed.flush()).is_err()
                            {
                                continue;
                            }
                            *link = Link::Up(Box::new(sealed));
                        }
                        brain.forgotten.store(false, Ordering::Relaxed);
                        drop(brain);
                        crate::log::step("connected to a paired computer");
                        failures = 0;
                        refusals = 0;
                        read_replies(Box::new(opened), &pending, &|message| crate::remote::moved(&pairing, &paired.id, message));
                        let Some(brain) = weak.upgrade() else {
                            pending.lock().unwrap().clear();
                            return;
                        };
                        *brain.stdin.lock().unwrap() = Link::Waiting(Vec::new());
                        pending.lock().unwrap().clear();
                        eprintln!("the connection to the Mac was lost; reconnecting");
                    }
                    Err(error) if error.is::<crate::remote::Forgotten>() => {
                        refusals += 1;
                        if refusals >= 2 {
                            eprintln!("{error}");
                            let _ = std::fs::rename(&pairing, pairing.with_file_name("pairing.forgotten.json"));
                            if let Some(brain) = weak.upgrade() {
                                brain.forgotten.store(true, Ordering::Relaxed);
                            }
                            refusals = 0;
                        }
                    }
                    Err(error) => {
                        refusals = 0;
                        if failures % 10 == 0 {
                            eprintln!("could not reach the Mac: {error:#}");
                        }
                        failures += 1;
                    }
                }
                // A Mac that wakes or a network that comes back is found within two seconds.
                std::thread::sleep(std::time::Duration::from_secs(failures.clamp(1, 2) as u64));
            }
        });
        if let Err(error) = spawned {
            eprintln!("could not start the connection to the Mac: {error}");
        }
        brain
    }

    /// No brain will answer again (`Link::Down`): the window says so instead of waiting.
    pub fn gone(&self) -> bool {
        matches!(*self.stdin.lock().unwrap(), Link::Down)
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
        matches!(*self.stdin.lock().unwrap(), Link::Up(_))
    }

    /// Ends the connection to the paired computer, if there is one: it is made again at once, reading the pairing
    /// anew. After a new pairing, and when a phone comes back from sleep with a connection that may have died.
    pub fn drop_link(&self) {
        crate::remote::hang_up(&self.link);
    }

    /// Ends the connection for good: the pairing was forgotten. Every call waiting fails, and `gone` is true.
    pub fn close(&self) {
        self.closed.store(true, Ordering::Relaxed);
        self.drop_link();
        *self.stdin.lock().unwrap() = Link::Down;
        self.pending.lock().unwrap().clear();
    }

    /// Whether a brain is there to ask: this computer's own once it was started (`wake`), a paired one always (what
    /// is asked while it is out of reach waits for it).
    pub fn awake(&self) -> bool {
        self.home.is_none() || self.awake.load(Ordering::Relaxed)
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
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        if let Some(kept) = KEPT.iter().find(|kept| **kept == method) {
            self.kept.lock().unwrap().insert(kept, params.clone());
        }
        let (reply, answer) = async_channel::bounded(1);
        self.pending.lock().unwrap().insert(id, reply);
        let line = json!({ "id": id, "method": method, "params": params }).to_string();
        let sent = {
            let mut stdin = self.stdin.lock().unwrap();
            writeln!(stdin, "{line}").and_then(|()| stdin.flush())
        };
        if sent.is_err() {
            self.pending.lock().unwrap().remove(&id);
        }
        async move {
            sent.map_err(|error| format!("the brain is not running: {error}"))?;
            answer.recv().await.unwrap_or_else(|_| Err("the brain stopped".into()))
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
        .env("SPACES_VERSION", env!("CARGO_PKG_VERSION"));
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

/// Hands each answer to the call waiting for it, until the stream ends. The caller then fails every call still waiting,
/// after it decided where the next ones go.
/// Hands each answer to the request waiting for it, and any other message (one the brain sent unasked) to `unasked`.
fn read_replies(stdout: Box<dyn std::io::Read + Send>, replies: &Pending, unasked: &dyn Fn(&Value)) {
    for line in BufReader::new(stdout).lines().map_while(Result::ok) {
        let Ok(message) = serde_json::from_str::<Value>(&line) else {
            eprintln!("the brain wrote a line that is not JSON: {line}");
            continue;
        };
        let Some(id) = message.get("id").and_then(Value::as_u64) else {
            unasked(&message);
            continue;
        };
        let Some(reply) = replies.lock().unwrap().remove(&id) else { continue };
        let result = match message.get("error").and_then(Value::as_str) {
            Some(error) => Err(error.to_owned()),
            None => Ok(message.get("result").cloned().unwrap_or(Value::Null)),
        };
        // The caller may be gone, as a view that was reloaded while it waited is.
        let _ = reply.try_send(result);
    }
}

impl Drop for Brain {
    fn drop(&mut self) {
        // Closing stdin asks the brain to close its storage and exit; the kill covers one that does not.
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}
