//! `spaces://` links other than a pairing, handed to the app's scripts.
//!
//! The bundle claims the scheme (`scripts/bundle.sh`, the Windows installer's registry keys), so a browser, Shortcuts,
//! Raycast or a bookmarklet can open `spaces://…`. A pairing link (`spaces://pair#…`) stays the kernel's own: it asks
//! before it connects (`kernel::connect`). Any other is posted on the bus as `link`, `{ url, from }`, for `main.js` to
//! route (`seed/lib/links.js`). Any web page can fire such a link, so it is untrusted input: the kernel only checks its
//! shape and length, and the app decides what, if anything, it does.
//!
//! A link that opens the app arrives before the app's scripts listen. Links are kept until the window's copy says it
//! is ready (`host.ready("window")`), then posted in the order they came.
//!
//! A `file://` address is a file another app handed over: on a phone, "Spaces" in another app's share sheet or Files'
//! "Open in" (the document types in `ios/Info.plist`). It is kept as a dropped file is (`files::hand_over`), so it
//! lands in the prompt field in sight, to be sent or not by the person; nothing is sent for them.

use std::sync::Mutex;

use serde_json::json;

/// The longest link passed on, in bytes: a clip of a page fits, a megabyte of it does not.
pub const LONGEST: usize = 8 * 1024;

/// What a link opened from outside is.
#[derive(Debug, PartialEq)]
pub enum Opened {
    /// A pairing, the kernel's to ask about.
    Pairing(crate::remote::Pairing),
    /// Any other link of the scheme, the app's to route.
    Link(String),
    /// A file of this device another app handed over, to attach as a dropped one.
    File(std::path::PathBuf),
    /// Not a link of Spaces, or too long, or holding control characters: dropped.
    Foreign,
}

/// Sorts a link opened from outside.
pub fn classify(link: &str) -> Opened {
    let link = link.trim();
    if let Some(path) = file_path(link) {
        return Opened::File(path);
    }
    if let Some(pairing) = crate::remote::Pairing::from_link(link) {
        return Opened::Pairing(pairing);
    }
    let scheme = link.get(..9).is_some_and(|start| start.eq_ignore_ascii_case("spaces://"));
    // A pairing link that did not parse is a broken pairing, not something for the app.
    let pairing = link.get(..13).is_some_and(|start| start.eq_ignore_ascii_case("spaces://pair"));
    if !scheme || pairing || link.len() > LONGEST || link.chars().any(char::is_control) {
        return Opened::Foreign;
    }
    Opened::Link(link.to_owned())
}

/// The path of a `file://` address (`file:///a/b%20c.pdf`, or with `localhost`), when it is one.
fn file_path(link: &str) -> Option<std::path::PathBuf> {
    let rest = link.get(..7).filter(|start| start.eq_ignore_ascii_case("file://")).map(|_| &link[7..])?;
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    let path = crate::remote::unescape(rest.split(['?', '#']).next().unwrap_or_default())?;
    (path.starts_with('/') && !path.chars().any(char::is_control)).then(|| path.into())
}

struct Waiting {
    ready: bool,
    links: Vec<(String, &'static str)>,
}

static WAITING: Mutex<Waiting> = Mutex::new(Waiting { ready: false, links: Vec::new() });

/// Passes a link to the app, now or once it is ready. `from` says how it came: "system" (the Mac or the phone opened
/// it), "start" (the program was started with it) or "handed" (a later start left it for this window).
pub fn receive(link: String, from: &'static str) {
    // Pin an opening to the computer selected at receipt, even while the app is
    // loading. A later selection must not receive the previous computer's link.
    if !crate::DESKTOP && let Some(side) = crate::sides::shown().filter(|s| s.device.is_some()) {
        if let Some(path) = file_path(&link) { return side.open_file(path); }
        return side.navigate("link", json!({ "url": link, "from": from }));
    }
    let mut waiting = WAITING.lock().unwrap();
    if waiting.ready {
        drop(waiting);
        post(&link, from);
    } else if waiting.links.len() < 32 {
        waiting.links.push((link, from));
    }
}

/// The window's copy said it is ready: what waited is posted.
pub fn ready() {
    let links = {
        let mut waiting = WAITING.lock().unwrap();
        waiting.ready = true;
        std::mem::take(&mut waiting.links)
    };
    for (link, from) in links {
        post(&link, from);
    }
}

fn post(link: &str, from: &str) {
    if let Some(path) = file_path(link) {
        return attach(path);
    }
    crate::bus::post("link".into(), json!({ "url": link, "from": from }));
}

/// Keeps a file handed over by another app on the Spaces in sight, as a dropped file: the field in sight shows it.
fn attach(path: std::path::PathBuf) {
    let Some(side) = crate::sides::shown() else {
        return eprintln!("a file was handed over before any Spaces was shown");
    };
    side.open_file(path);
}

pub(crate) fn hand_over(side: std::sync::Arc<crate::sides::Side>, path: std::path::PathBuf) {
    std::thread::spawn(move || {
        let taken = pollster::block_on(crate::files::hand_over(&side, std::slice::from_ref(&path)));
        if !crate::DESKTOP { finish_inbox(&path, taken); }
    });
}

fn finish_inbox(path: &std::path::Path, taken: bool) {
    if taken && path.parent().is_some_and(|parent| parent.ends_with("Documents/Inbox")) {
        drop(std::fs::remove_file(path));
    }
}

/// Sorts what the system opened: a pairing goes to `pairing`, any other link of Spaces to the app.
pub fn opened(link: &str, from: &'static str, pairing: impl FnOnce(crate::remote::Pairing)) {
    match classify(link) {
        Opened::Pairing(found) => pairing(found),
        Opened::Link(link) => receive(link, from),
        Opened::File(_) => receive(link.trim().to_owned(), from),
        Opened::Foreign => eprintln!("not a link of Spaces: {}", link.split(['#', '?']).next().unwrap_or_default()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn phone_inbox_waits_for_a_successful_drop() {
        let root = std::env::temp_dir().join(format!("spaces-inbox-{}", std::process::id()));
        let file = root.join("Documents/Inbox/file.txt");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "keep me").unwrap();
        finish_inbox(&file, false);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "keep me");
        finish_inbox(&file, true);
        assert!(!file.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_pairing_stays_the_kernels_and_any_other_link_of_spaces_goes_to_the_app() {
        assert_eq!(classify("spaces://space/diet"), Opened::Link("spaces://space/diet".into()));
        assert_eq!(classify("  SPACES://add?text=milk  "), Opened::Link("SPACES://add?text=milk".into()));
        assert_eq!(classify("https://example.com"), Opened::Foreign);
        assert_eq!(classify("spaces:/space/diet"), Opened::Foreign);
        // A broken pairing is never handed to the app as a link.
        assert_eq!(classify("spaces://pair#p=1"), Opened::Foreign);
        assert_eq!(classify("spaces://space/diet\u{0}x"), Opened::Foreign);
        assert_eq!(classify(&format!("spaces://clip?text={}", "a".repeat(LONGEST))), Opened::Foreign);
    }

    #[test]
    fn a_file_another_app_handed_over_is_a_file_to_attach() {
        assert_eq!(classify("file:///private/var/Documents/Inbox/Q3%20report.pdf"), Opened::File("/private/var/Documents/Inbox/Q3 report.pdf".into()));
        assert_eq!(classify("FILE://localhost/tmp/a.png"), Opened::File("/tmp/a.png".into()));
        assert_eq!(classify("file://relative/a.png"), Opened::Foreign);
        assert_eq!(classify("file:///tmp/a%00b"), Opened::Foreign);
        assert_eq!(classify("file:///tmp/%zz"), Opened::Foreign);
    }

    #[test]
    fn links_wait_for_the_app_and_then_come_in_order() {
        let _alone = crate::bus::SERIAL.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let seen = || {
            let snapshot = crate::bus::recent_for_tests();
            snapshot.into_iter().filter(|(name, _)| name == "link").map(|(_, value)| value["url"].as_str().unwrap_or_default().to_owned()).collect::<Vec<_>>()
        };
        receive("spaces://one".into(), "start");
        receive("spaces://two".into(), "system");
        assert!(!seen().contains(&"spaces://one".to_owned()), "nothing is posted before the app is ready");
        ready();
        receive("spaces://three".into(), "handed");
        let posted = seen();
        let at = |url: &str| posted.iter().position(|one| one == url).unwrap_or(usize::MAX);
        assert!(at("spaces://one") < at("spaces://two") && at("spaces://two") < at("spaces://three"), "{posted:?}");
    }
}
