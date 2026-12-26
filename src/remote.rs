//! A phone's connection to the brain of the person's Mac (`brain/src/remote.ts`), over the network.
//!
//! The phone was paired once and keeps `<home>/pairing.json`: the Mac's addresses and port, its device id and a
//! 32-byte key. It connects to the first address that authenticates, sends its id and a fresh nonce in the clear, and reads
//! the Mac's nonce. Each direction then has its own key (HKDF-SHA256 of the device key, salted with both nonces), and
//! every message is a frame sealed with ChaCha20-Poly1305: its length, then the ciphertext and tag, with a counter as
//! nonce. The messages are the brain's JSON lines; `Sealed` and `Opened` turn the connection back into lines, so the
//! brain is spoken to as over its stdio (`brain.rs`).
//!
//! The pairing reaches the phone as a link its Camera reads from the QR code in Settings › Phone on the Mac,
//! `spaces://pair#p=<port>&i=<id>&k=<key, base64url>&h=<host>,<host>`, which opens Spaces (`Pairing::from_link`).

use std::{
    io::{Read, Write},
    net::{IpAddr, SocketAddr, TcpStream, ToSocketAddrs},
    sync::{Arc, Mutex, mpsc},
    path::Path,
    time::Duration,
};

use anyhow::{Context, anyhow, bail};
use base64::Engine;
use ring::{aead, hkdf};
use serde::{Deserialize, Serialize};

#[derive(Debug, PartialEq, Deserialize, Serialize)]
pub struct Pairing {
    pub port: u16,
    pub hosts: Vec<String>,
    pub id: String,
    pub key: String,
    /// What the computer that made the link is called ("Anna's Mac"), for a desktop to say where it is connected.
    /// Links made before it had none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
}

// A delayed address update or revocation must not overwrite a replacement pairing.
static PAIRING_FILES: Mutex<()> = Mutex::new(());

pub fn set_aside(path: &Path, id: &str) -> bool {
    let _guard = PAIRING_FILES.lock().unwrap();
    if !Pairing::read(path).is_ok_and(|pair| pair.id == id) { return false; }
    if let Err(error) = std::fs::rename(path, path.with_file_name("pairing.forgotten.json")) {
        eprintln!("could not set aside the forgotten pairing: {error}");
    }
    true
}

impl Pairing {
    pub fn read(path: &Path) -> anyhow::Result<Self> {
        let text = std::fs::read_to_string(path).with_context(|| format!("reading {}", path.display()))?;
        Ok(serde_json::from_str(&text)?)
    }

    /// The pairing in a link the Mac showed as a QR code, or `None` for any other link or one that is not whole.
    pub fn from_link(link: &str) -> Option<Self> {
        let fragment = link.strip_prefix("spaces://pair#")?;
        let (mut port, mut id, mut key, mut hosts, mut named, mut host) = (None, None, None, None, None, None);
        for field in fragment.split('&') {
            let (name, value) = field.split_once('=')?;
            match name {
                "p" => port = value.parse::<u16>().ok(),
                "i" => id = Some(unescape(value)?),
                "k" => key = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(value).ok(),
                "h" => hosts = value.split(',').filter(|host| !host.is_empty()).map(unescape).collect::<Option<Vec<_>>>(),
                "host" => host = Some(unescape(value)?).filter(|id| !id.is_empty()),
                "n" => named = unescape(value).map(|name| name.trim().to_owned()).filter(|name| !name.is_empty()),
                _ => {}
            }
        }
        let (port, id, key, hosts) = (port?, id?, key?, hosts?);
        if key.len() != 32 || id.is_empty() || hosts.is_empty() {
            return None;
        }
        Some(Self { port, hosts, id, key: base64::engine::general_purpose::STANDARD.encode(key), name: named, host })
    }

    /// Keeps the pairing where `read` finds it, readable by this app alone.
    pub fn write(&self, path: &Path) -> anyhow::Result<()> {
        let _guard = PAIRING_FILES.lock().unwrap();
        self.write_locked(path)
    }

    fn write_locked(&self, path: &Path) -> anyhow::Result<()> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let partial = path.with_extension("partial");
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create(true).truncate(true);
        // Readable by this person alone. On Windows the file is in their own profile, which only they can read.
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options.open(&partial)?;
        file.write_all(&serde_json::to_vec(self)?)?;
        file.sync_all()?;
        std::fs::rename(&partial, path)?;
        Ok(())
    }
}

/// A link's percent-escapes undone (`encodeURIComponent` on the Mac), or `None` for a broken one.
pub fn unescape(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

struct Len(usize);

impl hkdf::KeyType for Len {
    fn len(&self) -> usize {
        self.0
    }
}

/// The key of one direction of a session: HKDF-SHA256 of the device key, salted with both nonces.
pub fn derive(key: &[u8], client: &[u8], server: &[u8], info: &[u8]) -> [u8; 32] {
    let salt = [client, server].concat();
    let prk = hkdf::Salt::new(hkdf::HKDF_SHA256, &salt).extract(key);
    let mut out = [0u8; 32];
    prk.expand(&[info], Len(32)).and_then(|okm| okm.fill(&mut out)).expect("32 bytes is a valid HKDF length");
    out
}

fn sealing_key(bytes: &[u8; 32]) -> aead::LessSafeKey {
    aead::LessSafeKey::new(aead::UnboundKey::new(&aead::CHACHA20_POLY1305, bytes).expect("a 32-byte key"))
}

fn nonce(counter: u64) -> aead::Nonce {
    let mut bytes = [0u8; 12];
    bytes[4..].copy_from_slice(&counter.to_be_bytes());
    aead::Nonce::assume_unique_for_key(bytes)
}

/// Seals one message as a frame: its length, then the ciphertext and its tag.
pub fn seal(key: &aead::LessSafeKey, counter: u64, plain: &[u8]) -> Vec<u8> {
    let mut body = plain.to_vec();
    key.seal_in_place_append_tag(nonce(counter), aead::Aad::empty(), &mut body).expect("a message within ChaCha20's limit");
    let mut frame = (body.len() as u32).to_be_bytes().to_vec();
    frame.extend_from_slice(&body);
    frame
}

/// Opens a frame's body, or fails when it was not sealed with `key` and `counter`.
pub fn open(key: &aead::LessSafeKey, counter: u64, mut body: Vec<u8>) -> anyhow::Result<Vec<u8>> {
    let length = key.open_in_place(nonce(counter), aead::Aad::empty(), &mut body).map_err(|_| anyhow!("a message that was not sealed by the Mac"))?.len();
    body.truncate(length);
    Ok(body)
}

/// Writes JSON lines, one sealed frame per line.
pub struct Sealed {
    stream: TcpStream,
    key: aead::LessSafeKey,
    counter: u64,
    line: Vec<u8>,
}

impl Write for Sealed {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.line.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        while let Some(end) = self.line.iter().position(|byte| *byte == b'\n') {
            let line: Vec<u8> = self.line.drain(..=end).collect();
            let frame = seal(&self.key, self.counter, &line[..line.len() - 1]);
            self.counter += 1;
            self.stream.write_all(&frame)?;
        }
        self.stream.flush()
    }
}

/// Reads the Mac's sealed frames back as JSON lines.
pub struct Opened {
    stream: TcpStream,
    key: aead::LessSafeKey,
    counter: u64,
    pending: Vec<u8>,
    at: usize,
}

impl Opened {
    fn frame(&mut self, limit: usize) -> std::io::Result<()> {
        let mut length = [0u8; 4];
        self.stream.read_exact(&mut length)?;
        let size = u32::from_be_bytes(length) as usize;
        if !(16..=limit).contains(&size) { return Err(std::io::Error::other("invalid sealed frame length")); }
        let mut body = vec![0u8; size];
        self.stream.read_exact(&mut body)?;
        let mut plain = open(&self.key, self.counter, body).map_err(std::io::Error::other)?;
        self.counter += 1;
        plain.push(b'\n');
        self.pending = plain;
        self.at = 0;
        Ok(())
    }
}

impl Read for Opened {
    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
        if self.at == self.pending.len() {
            match self.frame(256 * 1024 * 1024) {
                Err(error) if error.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(0),
                other => other?,
            }
        }
        let n = out.len().min(self.pending.len() - self.at);
        out[..n].copy_from_slice(&self.pending[self.at..self.at + n]);
        self.at += n;
        Ok(n)
    }
}

type Session = (Sealed, Opened, TcpStream);

/// Race sessions, not TCP sockets. A fast answer on yesterday's LAN must not hide a working route.
pub fn connect(pairing: &Pairing, current: impl Fn() -> bool + Clone + Send + 'static) -> anyhow::Result<Session> {
    let key = base64::engine::general_purpose::STANDARD.decode(&pairing.key).context("the pairing's key")?;
    let (answered, answers) = mpsc::channel();
    let tried = Arc::new(Mutex::new(std::collections::HashSet::new()));
    let done = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let dial = {
        let (id, host, done) = (pairing.id.clone(), pairing.host.clone(), done.clone());
        move |address: SocketAddr| {
            if done.load(std::sync::atomic::Ordering::Relaxed) || !tried.lock().unwrap().insert(address) { return; }
            let (answered, id, key, host) = (answered.clone(), id.clone(), key.clone(), host.clone());
            let (done, current) = (done.clone(), current.clone());
            std::thread::spawn(move || {
                let active = || !done.load(std::sync::atomic::Ordering::Relaxed) && current();
                if !active() { return; }
                let session = TcpStream::connect_timeout(&address, Duration::from_secs(3)).map_err(anyhow::Error::from)
                    .and_then(|stream| handshake(stream, &id, &key, host.as_deref(), active));
                let _ = answered.send(session);
            });
        }
    };
    for name in &pairing.hosts {
        let port = pairing.port;
        if let Ok(ip) = name.parse::<IpAddr>() {
            dial(SocketAddr::new(ip, port));
        } else {
            let (name, dial) = (name.clone(), dial.clone());
            std::thread::spawn(move || {
                if let Ok(addresses) = (name.as_str(), port).to_socket_addrs() {
                    for address in addresses { dial(address); }
                }
            });
        }
    }
    drop(dial);
    let result = first_session(answers);
    done.store(true, std::sync::atomic::Ordering::Relaxed);
    result
}

/// Even an explicit refusal is weaker evidence than a working authenticated route.
fn first_session<T>(answers: impl IntoIterator<Item = anyhow::Result<T>>) -> anyhow::Result<T> {
    let mut last = anyhow!("no address answered");
    let mut refused = false;
    for answer in answers {
        match answer {
            Ok(session) => return Ok(session),
            Err(error) => { refused |= error.is::<Forgotten>(); last = error; }
        }
    }
    if refused { Err(Forgotten.into()) } else { Err(last.context("the Mac did not answer")) }
}

/// Asks the system to probe an idle connection: after 20 s of silence, every 10 s, giving up after 4 unanswered.
/// Windows keeps its own defaults (two hours): its socket options are not libc's.
#[cfg(windows)]
fn keep_alive(_stream: &TcpStream) {}

/// Asks the system to probe an idle connection: after 20 s of silence, every 10 s, giving up after 4 unanswered.
#[cfg(not(windows))]
fn keep_alive(stream: &TcpStream) {
    use std::os::fd::AsRawFd;
    let fd = stream.as_raw_fd();
    let set = |level: libc::c_int, name: libc::c_int, value: libc::c_int| unsafe {
        libc::setsockopt(fd, level, name, (&value as *const libc::c_int).cast(), std::mem::size_of::<libc::c_int>() as libc::socklen_t)
    };
    set(libc::SOL_SOCKET, libc::SO_KEEPALIVE, 1);
    // The idle time before the first probe: `TCP_KEEPALIVE` on Apple's systems, `TCP_KEEPIDLE` on Linux.
    #[cfg(target_vendor = "apple")]
    set(libc::IPPROTO_TCP, libc::TCP_KEEPALIVE, 20);
    #[cfg(not(target_vendor = "apple"))]
    set(libc::IPPROTO_TCP, libc::TCP_KEEPIDLE, 20);
    set(libc::IPPROTO_TCP, libc::TCP_KEEPINTVL, 10);
    set(libc::IPPROTO_TCP, libc::TCP_KEEPCNT, 4);
}

/// Wakes both halves, including a writer stalled on a full socket buffer.
pub fn hang_up(socket: &TcpStream) {
    let _ = socket.shutdown(std::net::Shutdown::Both);
}

/// The Mac said where it is now (`{ hosts, port }`, sealed, at each connection: `serveConnection` in
/// `brain/src/remote.ts`): the pairing at `path` keeps it, so the next connection tries the Mac's addresses of today
/// rather than those of the day it was paired, which a restart (a new Tailscale machine) or another router took away.
/// Only for the pairing this connection was made with (`id`): one paired anew meanwhile is left as it is.
pub fn moved(path: &Path, id: &str, message: &serde_json::Value) {
    let hosts: Option<Vec<String>> = message
        .get("hosts")
        .and_then(serde_json::Value::as_array)
        .map(|hosts| hosts.iter().filter_map(serde_json::Value::as_str).filter(|host| !host.is_empty()).map(str::to_owned).collect());
    let port = message.get("port").and_then(serde_json::Value::as_u64).and_then(|port| u16::try_from(port).ok());
    let (Some(hosts), Some(port)) = (hosts, port) else { return };
    if hosts.is_empty() {
        return;
    }
    let _guard = PAIRING_FILES.lock().unwrap();
    let Ok(mut pairing) = Pairing::read(path) else { return };
    if pairing.id != id || (pairing.hosts == hosts && pairing.port == port) {
        return;
    }
    pairing.hosts = hosts;
    pairing.port = port;
    match pairing.write_locked(path) {
        Ok(()) => crate::log::step("the Mac's addresses changed; the pairing follows them"),
        Err(error) => eprintln!("could not keep the Mac's new addresses: {error:#}"),
    }
}

/// The Mac answered and does not know this phone: it was forgotten in Settings › Phone, or paired anew elsewhere.
#[derive(Debug)]
pub struct Forgotten;

impl std::fmt::Display for Forgotten {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("the Mac does not know this phone: pair it again")
    }
}

impl std::error::Error for Forgotten {}

fn server_nonce(reader: &mut impl Read, host: Option<&str>) -> anyhow::Result<Vec<u8>> {
    let mut line = Vec::new();
    let mut byte = [0u8; 1];
    loop {
        if reader.read(&mut byte)? == 0 {
            bail!("connection ended before the hello");
        }
        if byte[0] == b'\n' {
            break;
        }
        line.push(byte[0]);
        if line.len() > 4096 {
            bail!("the Mac's answer is too long");
        }
    }
    let answer: serde_json::Value = serde_json::from_slice(&line)?;
    if answer["refused"] == "unknown-device" {
        if let Some(from) = answer["host"].as_str().filter(|id| !id.is_empty())
            && host.is_none_or(|expected| expected == from) {
            return Err(Forgotten.into());
        }
        bail!("another computer answered");
    }
    let theirs = base64::engine::general_purpose::STANDARD.decode(answer["nonce"].as_str().unwrap_or_default())?;
    if theirs.len() != 16 {
        bail!("the Mac's nonce is not 16 bytes");
    }
    Ok(theirs)
}

fn handshake(mut stream: TcpStream, id: &str, key: &[u8], host: Option<&str>, active: impl Fn() -> bool) -> anyhow::Result<Session> {
    stream.set_nodelay(true)?;
    stream.set_write_timeout(Some(Duration::from_secs(10)))?;
    // A connection that died with no word (the Mac slept, the phone left the network) is found by TCP keepalive
    // within about a minute, instead of a read that waits for ever and a window that stands still.
    keep_alive(&stream);
    let mut mine = [0u8; 16];
    ring::rand::SecureRandom::fill(&ring::rand::SystemRandom::new(), &mut mine).map_err(|_| anyhow!("no randomness"))?;
    let b64 = base64::engine::general_purpose::STANDARD;
    let hello = serde_json::json!({ "v": 1, "id": id, "nonce": b64.encode(mine) });
    if !active() { bail!("the connection was cancelled"); }
    stream.write_all(format!("{hello}\n").as_bytes())?;
    // A plaintext nonce or explicit refusal. An interrupted or older handshake may simply end.
    stream.set_read_timeout(Some(Duration::from_secs(5)))?;
    let theirs = server_nonce(&mut stream, host)?;
    let up = derive(key, &mine, &theirs, b"spaces c2s");
    let down = derive(key, &mine, &theirs, b"spaces s2c");
    let reader = stream.try_clone()?;
    let link = stream.try_clone()?;
    let mut sealed = Sealed { stream, key: sealing_key(&up), counter: 0, line: Vec::new() };
    let mut opened = Opened { stream: reader, key: sealing_key(&down), counter: 0, pending: Vec::new(), at: 0 };
    // New Macs volunteer their addresses; an older one speaks only when asked. In either case verify a
    // sealed frame before choosing the winner. Leave it for read_replies (it may be an address change).
    if !active() { bail!("the connection was cancelled"); }
    sealed.write_all(b"{\"id\":0,\"method\":\"remote.me\",\"params\":{}}\n")?;
    sealed.flush()?;
    opened.frame(128 * 1024)?;
    opened.stream.set_read_timeout(None)?;
    Ok((sealed, opened, link))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_cancelled_dial_sends_neither_connection_nor_hello() {
        use std::{net::TcpListener, sync::atomic::{AtomicUsize, Ordering}};
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        listener.set_nonblocking(true).unwrap();
        let addr = listener.local_addr().unwrap();
        let mut pairing = Pairing::from_link(SHOWN).unwrap();
        pairing.hosts = vec![addr.ip().to_string()];
        pairing.port = addr.port();
        assert!(connect(&pairing, || false).is_err());
        assert_eq!(listener.accept().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
        let checks = Arc::new(AtomicUsize::new(0));
        assert!(connect(&pairing, move || checks.fetch_add(1, Ordering::SeqCst) == 0).is_err());
        let (mut client, _) = listener.accept().unwrap();
        client.set_nonblocking(false).unwrap(); // macOS: an accepted socket inherits it from the listener
        client.set_read_timeout(Some(Duration::from_secs(1))).unwrap();
        assert_eq!(client.read(&mut [0]).unwrap(), 0);
    }

    #[test]
    fn a_sealed_frame_opens_with_its_key_and_counter_only() {
        let key = sealing_key(&derive(b"device key", &[1; 16], &[2; 16], b"spaces c2s"));
        let frame = seal(&key, 7, b"{\"id\":1}");
        let body = frame[4..].to_vec();
        assert_eq!(u32::from_be_bytes(frame[..4].try_into().unwrap()) as usize, body.len());
        assert_eq!(open(&key, 7, body.clone()).unwrap(), b"{\"id\":1}");
        assert!(open(&key, 8, body.clone()).is_err());
        let other = sealing_key(&derive(b"device key", &[1; 16], &[3; 16], b"spaces c2s"));
        assert!(open(&other, 7, body).is_err());
    }
    /// The link `pairLink` in `brain/src/remote.ts` makes, for a key of 32 bytes of 0xfb.
    const SHOWN: &str = "spaces://pair#p=47823&i=0f3c9a52-7d1e-4b8a-9c36-2e5f8a1b4d70&k=-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_v7-_s&h=Studio.local,192.168.0.10,100.101.102.103";

    #[test]
    fn the_link_the_mac_shows_pairs_the_phone() {
        let pairing = Pairing::from_link(SHOWN).expect("a pairing");
        assert_eq!(pairing.port, 47823);
        assert_eq!(pairing.id, "0f3c9a52-7d1e-4b8a-9c36-2e5f8a1b4d70");
        assert_eq!(pairing.hosts, ["Studio.local", "192.168.0.10", "100.101.102.103"]);
        assert_eq!(base64::engine::general_purpose::STANDARD.decode(&pairing.key).unwrap(), [0xfb; 32]);
        assert_eq!(pairing.name, None, "a link made before names had none");
        let named = Pairing::from_link(&format!("{SHOWN}&n=Studio%20Mac")).expect("a pairing");
        assert_eq!(named.name.as_deref(), Some("Studio Mac"));
    }

    #[test]
    fn paired_host_survives_the_link_and_storage() {
        let p = Pairing::from_link(&format!("{SHOWN}&host=studio")).unwrap();
        let stored = serde_json::to_value(p).unwrap();
        assert_eq!(stored["host"], "studio");
    }

    #[test]
    fn interrupted_hello_and_other_hosts_are_not_revocation() {
        let refused = b"{\"refused\":\"unknown-device\",\"host\":\"studio\"}\n";
        let forgotten = |bytes: &[u8], host| server_nonce(&mut &bytes[..], host).unwrap_err().is::<Forgotten>();
        assert!(!forgotten(b"", None));
        assert!(!forgotten(b"{", Some("studio")));
        assert!(!forgotten(refused, Some("another")));
        assert!(forgotten(refused, None));
        assert!(forgotten(refused, Some("studio")));
        assert!(!forgotten(b"{\"refused\":\"unknown-device\"}\n", None));
    }

    #[test]
    fn a_working_route_wins_after_a_failed_handshake_or_refusal() {
        assert_eq!(first_session([Err(anyhow!("bad nonce")), Err(Forgotten.into()), Ok(3)]).unwrap(), 3);
        assert!(first_session::<()>([Err(Forgotten.into()), Err(anyhow!("no route"))]).unwrap_err().is::<Forgotten>());
        assert!(!first_session::<()>([Err(anyhow!("EOF"))]).unwrap_err().is::<Forgotten>());
    }

    #[test]
    fn a_working_session_keeps_its_first_sealed_message_and_counters() {
        use std::{io::{BufRead, BufReader}, net::TcpListener};
        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        let addr = listener.local_addr().unwrap();
        let mut pairing = Pairing::from_link(SHOWN).unwrap();
        pairing.hosts = vec![addr.ip().to_string()];
        pairing.port = addr.port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut reader = BufReader::new(stream.try_clone().unwrap());
            let mut line = String::new();
            reader.read_line(&mut line).unwrap();
            let hello: serde_json::Value = serde_json::from_str(&line).unwrap();
            let b64 = base64::engine::general_purpose::STANDARD;
            let client = b64.decode(hello["nonce"].as_str().unwrap()).unwrap();
            let nonce = [2; 16];
            writeln!(stream, "{}", serde_json::json!({"nonce": b64.encode(nonce)})).unwrap();
            let up = sealing_key(&derive(&[0xfb; 32], &client, &nonce, b"spaces c2s"));
            let down = sealing_key(&derive(&[0xfb; 32], &client, &nonce, b"spaces s2c"));
            let mut len = [0; 4];
            reader.read_exact(&mut len).unwrap();
            let mut frame = vec![0; u32::from_be_bytes(len) as usize];
            reader.read_exact(&mut frame).unwrap();
            let probe: serde_json::Value = serde_json::from_slice(&open(&up, 0, frame).unwrap()).unwrap();
            assert_eq!(probe["method"], "remote.me");
            for (counter, data) in [(0, b"first".as_slice()), (1, b"second".as_slice())] {
                stream.write_all(&seal(&down, counter, data)).unwrap();
            }
        });
        let (_, reader, _) = connect(&pairing, || true).unwrap();
        let lines: Vec<_> = BufReader::new(reader).lines().collect::<Result<_, _>>().unwrap();
        assert_eq!(lines, ["first", "second"]);
        server.join().unwrap();
    }

    #[test]
    fn any_other_link_pairs_nothing() {
        let without = |field: &str| {
            let (head, fragment) = SHOWN.split_once('#').unwrap();
            format!("{head}#{}", fragment.split('&').filter(|one| !one.starts_with(field)).collect::<Vec<_>>().join("&"))
        };
        for link in [
            "https://usespaces.app/pair#p=1",
            &SHOWN.replace("spaces://pair#", "spaces://other#"),
            &without("p="),
            &without("i="),
            &without("k="),
            &without("h="),
            &SHOWN.replace("&k=", "&k=AAAA"),
            &SHOWN.replace("p=47823", "p=99999"),
            &SHOWN.replace("h=", "h=bad%zz,"),
            &format!("{}&h=", SHOWN.split("&h=").next().unwrap()),
        ] {
            assert_eq!(Pairing::from_link(link), None, "{link}");
        }
    }

    #[test]
    fn a_new_pairing_ends_the_connection_to_the_mac() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let phone = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut mac, _) = listener.accept().unwrap();
        hang_up(&phone);
        mac.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        assert_eq!(mac.read(&mut [0u8; 1]).unwrap(), 0, "the Mac sees the phone leave");
        hang_up(&phone);
    }

    #[test]
    fn a_pairing_follows_the_mac_to_its_new_addresses() {
        let folder = std::env::temp_dir().join(format!("spaces-moved-{}", std::process::id()));
        let path = folder.join("pairing.json");
        let pairing = Pairing::from_link(SHOWN).unwrap();
        pairing.write(&path).unwrap();
        let id = pairing.id.clone();
        let now = serde_json::json!({ "hosts": ["Studio.local", "192.168.0.11", "100.90.1.2"], "port": 47824 });
        // Not a message about where the Mac is, or one about another pairing: nothing changes.
        for (message, of) in [
            (serde_json::json!({ "hosts": [], "port": 47824 }), id.as_str()),
            (serde_json::json!({ "hosts": ["a.local"] }), id.as_str()),
            (serde_json::json!({ "hosts": ["a.local"], "port": 70000 }), id.as_str()),
            (serde_json::json!({ "topic": "x" }), id.as_str()),
            (now.clone(), "another-device"),
        ] {
            moved(&path, of, &message);
            assert_eq!(Pairing::read(&path).unwrap(), pairing, "{message}");
        }
        moved(&path, &id, &now);
        let kept = Pairing::read(&path).unwrap();
        assert_eq!(kept.hosts, ["Studio.local", "192.168.0.11", "100.90.1.2"]);
        assert_eq!(kept.port, 47824);
        assert_eq!((kept.id, kept.key, kept.name), (pairing.id, pairing.key, pairing.name), "the rest of the pairing stays");
        std::fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn a_kept_pairing_reads_back_and_only_this_app_may_read_it() {
        use std::os::unix::fs::PermissionsExt;
        let folder = std::env::temp_dir().join(format!("spaces-pairing-{}", std::process::id()));
        let path = folder.join("pairing.json");
        let pairing = Pairing::from_link(SHOWN).unwrap();
        pairing.write(&path).unwrap();
        assert_eq!(Pairing::read(&path).unwrap(), pairing);
        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        std::fs::remove_dir_all(folder).unwrap();
    }
}
