//! What this window does itself, on the computer it runs on.
//!
//! The rule (`brain/src/device.ts` says it for the brain): the brain holds the state, and the window a person presses
//! in does the act. A window of another computer's Spaces (`crate::remote`) is a Spaces of its own that is served by
//! that brain, so a file it opens opens here, its file dialog is this computer's, and what it saves lands in this
//! computer's Downloads. The brain is asked only for the bytes (`files.read`, `space.export`) or handed them
//! (`files.receive`); it never opens, shows or asks anything on its own computer for another device, and refuses to.
//!
//! Scripts reach this through `host.open`, `host.download` and `host.pick` (`theme.rs`); a space's web page through
//! its bridge, whose requests `pages_proxy.rs` answers here instead of sending them on.

use std::{
    path::{Path, PathBuf},
    sync::LazyLock,
};

use gpui_kit::{App, PathPromptOptions};

/// What needs the app's own thread: the system's dialog, and handing a file to the system.
enum Ask {
    Open(PathBuf),
    Reveal(PathBuf),
    Pick(PathPromptOptions, async_channel::Sender<Result<Vec<PathBuf>, String>>),
}

static ASKS: LazyLock<(async_channel::Sender<Ask>, async_channel::Receiver<Ask>)> = LazyLock::new(async_channel::unbounded);

/// Answers what scripts and pages ask of this computer, for as long as the app runs. What an earlier run opened is
/// cleared away first: those copies were only for looking at.
pub fn follow(cx: &mut App) {
    let _ = std::fs::remove_dir_all(opened());
    cx.spawn(async move |cx| {
        while let Ok(ask) = ASKS.1.recv().await {
            // Development only: with `SPACES_DEV_OPENS=<file>` what would be handed to the system is written there
            // instead, a line each, so a test sees what a press opened without an app coming up on the screen.
            if let Some(log) = std::env::var_os("SPACES_DEV_OPENS")
                && let Some(line) = match &ask {
                    Ask::Open(path) => Some(format!("open {}\n", path.display())),
                    Ask::Reveal(path) => Some(format!("reveal {}\n", path.display())),
                    Ask::Pick(..) => None,
                }
            {
                use std::io::Write as _;
                if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(log) {
                    let _ = file.write_all(line.as_bytes());
                }
                continue;
            }
            match ask {
                // A phone has no app to hand a file to and no Finder (GPUI's calls do nothing on iOS): it shows the
                // file in QuickLook, and "reveal" offers the share sheet, where Save to Files is (`phone.rs`).
                #[cfg(target_os = "ios")]
                Ask::Open(path) => {
                    if let Err(error) = crate::phone::preview(readable(path)) {
                        tracing::warn!("could not show the file: {error}");
                    }
                }
                #[cfg(target_os = "ios")]
                Ask::Reveal(path) => {
                    if let Err(error) = crate::phone::share(vec![path], None, None, None) {
                        tracing::warn!("could not share the file: {error}");
                    }
                }
                #[cfg(not(target_os = "ios"))]
                Ask::Open(path) => cx.update(|cx| cx.open_with_system(&path)),
                #[cfg(not(target_os = "ios"))]
                Ask::Reveal(path) => cx.update(|cx| cx.reveal_path(&path)),
                // A phone's file dialog is Files (`photos.rs`); what was chosen is kept as copies here, as paths.
                #[cfg(target_os = "ios")]
                Ask::Pick(_options, reply) => match crate::photos::pick("files") {
                    Ok(picked) => {
                        cx.background_executor()
                            .spawn(async move {
                                let kept = picked.recv().await.unwrap_or_default().into_iter().filter_map(|(name, bytes)| keep(&name, &bytes).ok()).collect();
                                drop(reply.send(Ok(kept)).await);
                            })
                            .detach();
                    }
                    Err(error) => drop(reply.try_send(Err(error))),
                },
                #[cfg(not(target_os = "ios"))]
                Ask::Pick(options, reply) => {
                    let chosen = cx.update(|cx| prompt_for_paths(options, cx));
                    cx.background_executor()
                        .spawn(async move {
                            let answer = match chosen.await {
                                Ok(Ok(chosen)) => Ok(chosen.unwrap_or_default()),
                                Ok(Err(error)) => Err(error.to_string()),
                                Err(_) => Err("the dialog was closed before it answered".to_owned()),
                            };
                            drop(reply.send(answer).await);
                        })
                        .detach();
                }
            }
        }
    })
    .detach();
}

/// Where the copies of files opened from the other computer are kept, until the next start.
fn opened() -> PathBuf {
    crate::sides::own_home().join("opened")
}

/// A file's own name out of what was asked: no folder, no leading dot, never empty.
fn plain(name: &str) -> String {
    let name = name.rsplit(['/', '\\']).next().unwrap_or_default().trim().trim_start_matches('.');
    if name.is_empty() { "file".to_owned() } else { name.to_owned() }
}

/// `name` in `folder`, or "name 2.ext", "name 3.ext" when it is taken: nothing of the person's is written over.
fn free(folder: &Path, name: &str) -> PathBuf {
    let (stem, extension) = match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => (stem, format!(".{extension}")),
        _ => (name, String::new()),
    };
    let mut path = folder.join(name);
    let mut n = 2;
    while path.exists() {
        path = folder.join(format!("{stem} {n}{extension}"));
        n += 1;
    }
    path
}

fn write(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    // Written beside and moved into place, so a file is never seen half written.
    let partial = path.with_extension("part");
    std::fs::write(&partial, bytes)?;
    std::fs::rename(&partial, path)
}

/// Keeps `bytes` as `name` in this computer's Downloads, under a free name. Returns where.
pub fn download(name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    let path = free(&crate::paths::downloads(), &plain(name));
    write(&path, bytes)?;
    Ok(path)
}

/// Keeps `bytes` as `name` among the copies this window opened, each in a folder of its own so it keeps its name.
pub fn keep(name: &str, bytes: &[u8]) -> std::io::Result<PathBuf> {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let path = opened().join(n.to_string()).join(plain(name));
    write(&path, bytes)?;
    Ok(path)
}

/// Source and plain text a phone shows as a page of its own (`readable`), by extension: QuickLook on iOS takes `.ts` for
/// a video and offers to share it, and shows the rest flush against the screen's edge in a proportional font.
const TEXT: [&str; 52] = [
    "txt", "log", "json", "jsonc", "ts", "tsx", "mts", "cts", "js", "jsx", "mjs", "cjs", "rs", "py", "rb", "go", "java", "kt", "swift", "c",
    "h", "cc", "cpp", "hpp", "m", "cs", "php", "lua", "sql", "sh", "zsh", "bash", "fish", "toml", "yaml", "yml", "ini", "conf", "cfg", "env",
    "css", "scss", "less", "vue", "svelte", "gradle", "proto", "graphql", "diff", "patch", "dockerfile", "lock",
];

/// The most of a text file turned into a page; a larger one is shown as QuickLook shows it.
const PAGE_LIMIT: u64 = 4 * 1024 * 1024;

/// How a phone shows a file that QuickLook shows badly: Markdown rendered, text as text. None for the rest.
#[derive(Debug, PartialEq)]
enum Shown {
    Markdown,
    Text,
}

fn shown_as(path: &Path) -> Option<Shown> {
    let extension = path.extension().and_then(|extension| extension.to_str()).map(str::to_ascii_lowercase);
    match extension.as_deref() {
        Some("md" | "markdown" | "mdx") => Some(Shown::Markdown),
        Some(extension) if TEXT.contains(&extension) => Some(Shown::Text),
        // A file with no extension (a Makefile, a README, a LICENSE) is text when it reads as text.
        None => Some(Shown::Text),
        Some(_) => None,
    }
}

/// What a phone shows for a file: QuickLook on iOS shows a Markdown file as its source, code with no margins in a
/// proportional font, and some code not at all (`.ts` is a video to it). So such a file is first turned into a page
/// (kept beside the other copies, under its own name with `.html`), and that is what is shown: Markdown rendered,
/// JSON indented, other text as it is in a monospaced font. Any other file, one that cannot be read as UTF-8 text or
/// is larger than `PAGE_LIMIT`, is shown as it is. Raw HTML in a note is written out as text (markdown-rs's safe
/// defaults) and text is escaped, so a document cannot run anything in the preview.
#[cfg_attr(not(target_os = "ios"), allow(dead_code))]
pub fn readable(path: PathBuf) -> PathBuf {
    let Some(kind) = shown_as(&path) else { return path };
    if !path.metadata().is_ok_and(|file| file.is_file() && file.len() <= PAGE_LIMIT) {
        return path;
    }
    let Ok(source) = std::fs::read_to_string(&path) else { return path };
    if source.contains('\0') {
        return path;
    }
    let body = match kind {
        Shown::Markdown => {
            let options = markdown::Options { parse: markdown::ParseOptions::gfm(), compile: markdown::CompileOptions::gfm() };
            let Ok(body) = markdown::to_html_with_options(&source, &options) else { return path };
            body
        }
        Shown::Text => {
            let json = path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("json"));
            let text = json.then(|| serde_json::from_str::<serde_json::Value>(&source).ok().and_then(|value| serde_json::to_string_pretty(&value).ok())).flatten().unwrap_or(source);
            format!("<pre class=\"text\">{}</pre>", escape(&text))
        }
    };
    let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let stem = if kind == Shown::Markdown { path.file_stem().map(|stem| stem.to_string_lossy().into_owned()).unwrap_or_else(|| name.clone()) } else { name };
    keep(&format!("{stem}.html"), page(&stem, &body).as_bytes()).unwrap_or(path)
}

fn escape(text: &str) -> String {
    text.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;")
}

/// A file turned into a page that reads well on a phone, light or dark as the phone is.
fn page(title: &str, body: &str) -> String {
    let title = escape(title);
    format!(
        r#"<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>{title}</title><style>
body {{ font: -apple-system-body; font-family: -apple-system, system-ui, sans-serif; line-height: 1.55; margin: 0; padding: 20px 20px 48px; word-wrap: break-word; }}
h1, h2, h3 {{ line-height: 1.25; margin: 1.2em 0 .5em; }} h1:first-child, h2:first-child {{ margin-top: .2em; }}
pre, code {{ font-family: ui-monospace, Menlo, monospace; font-size: .88em; }}
code {{ background: rgba(127,127,127,.15); border-radius: 4px; padding: .1em .3em; }}
pre {{ background: rgba(127,127,127,.12); border-radius: 8px; padding: 12px; overflow-x: auto; }} pre code {{ background: none; padding: 0; }}
table {{ border-collapse: collapse; display: block; overflow-x: auto; }} th, td {{ border: 1px solid rgba(127,127,127,.35); padding: 6px 10px; text-align: left; }}
blockquote {{ margin: 0; padding-left: 14px; border-left: 3px solid rgba(127,127,127,.4); opacity: .85; }}
pre.text {{ background: none; padding: 0; white-space: pre-wrap; font-size: 13px; line-height: 1.5; }}
img {{ max-width: 100%; }} a {{ color: #0a84ff; }} hr {{ border: none; border-top: 1px solid rgba(127,127,127,.3); }}
</style></head><body>{body}</body></html>"#
    )
}

/// What a double-click would run rather than show, by its extension, as the brain's `RUNS` (`brain/src/open.ts`).
const RUNS: [&str; 26] = [
    "app", "command", "tool", "terminal", "pkg", "mpkg", "workflow", "scpt", "applescript", "action", "dmg", "jar", "fileloc", "webloc",
    "inetloc", "sh", "zsh", "bash", "exe", "bat", "cmd", "com", "msi", "ps1", "vbs", "lnk",
];

/// Whether opening `path` would run something. A copy written here is never executable, so only the name says.
pub fn runs(path: &Path) -> bool {
    path.extension().and_then(|extension| extension.to_str()).is_some_and(|extension| {
        let extension = extension.to_ascii_lowercase();
        extension == "scr" || RUNS.contains(&extension.as_str())
    })
}

/// Opens a file of this computer in the app for it; what would run is only shown in the file manager.
pub fn open(path: PathBuf) {
    drop(ASKS.0.try_send(if runs(&path) { Ask::Reveal(path) } else { Ask::Open(path) }));
}

/// Shows a file of this computer in the file manager, selected.
pub fn reveal(path: PathBuf) {
    drop(ASKS.0.try_send(Ask::Reveal(path)));
}

/// Opens this computer's dialog for choosing files. The answer comes once the person closed it: the paths chosen,
/// none when they chose nothing.
pub fn pick(multiple: bool, prompt: Option<String>) -> async_channel::Receiver<Result<Vec<PathBuf>, String>> {
    let (reply, answer) = async_channel::bounded(1);
    let options = PathPromptOptions { files: true, directories: false, multiple, prompt: prompt.map(Into::into) };
    drop(ASKS.0.try_send(Ask::Pick(options, reply)));
    answer
}

/// The most one file handed to the other computer may weigh, as the brain's own limit (`LIMIT` in `brain/src/files.ts`).
const LIMIT: u64 = 100 * 1024 * 1024;

/// The files at `paths` as the brain takes them (`files.receive`): each one's name and its bytes in base64. What is
/// not a file, cannot be read or is too large is left out.
pub fn read(paths: &[PathBuf]) -> Vec<(String, String)> {
    use base64::Engine as _;
    // Said, not skipped in silence: to the person a file that did not attach is a "+" that did nothing.
    let left = paths.iter().filter(|path| !path.metadata().is_ok_and(|file| file.is_file() && file.len() <= LIMIT)).count();
    if left > 0 {
        let text = if left == 1 { "1 item was not sent: a folder, or a file over 100 MB, cannot go to another computer.".to_owned() } else { format!("{left} items were not sent: folders, and files over 100 MB, cannot go to another computer.") };
        crate::bus::post("action-error".into(), serde_json::json!({ "text": text }));
    }
    paths
        .iter()
        .filter(|path| path.metadata().is_ok_and(|file| file.is_file() && file.len() <= LIMIT))
        .filter_map(|path| {
            let bytes = std::fs::read(path).map_err(|error| tracing::warn!("{} could not be read: {error}", path.display())).ok()?;
            Some((path.file_name()?.to_string_lossy().into_owned(), base64::engine::general_purpose::STANDARD.encode(bytes)))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_only_a_name() {
        assert_eq!(plain("../../.ssh/authorized_keys"), "authorized_keys");
        assert_eq!(plain(r"C:\Users\x\Startup\run.bat"), "run.bat");
        assert_eq!(plain(".zshrc"), "zshrc");
        assert_eq!(plain("  "), "file");
        assert_eq!(plain("Report Q3.pdf"), "Report Q3.pdf");
    }

    #[test]
    fn a_taken_name_is_left_alone() {
        let folder = std::env::temp_dir().join(format!("spaces-local-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        write(&folder.join("a.pdf"), b"1").unwrap();
        assert_eq!(free(&folder, "a.pdf"), folder.join("a 2.pdf"));
        write(&folder.join("a 2.pdf"), b"2").unwrap();
        assert_eq!(free(&folder, "a.pdf"), folder.join("a 3.pdf"));
        assert_eq!(free(&folder, "notes"), folder.join("notes"));
        assert_eq!(std::fs::read(folder.join("a.pdf")).unwrap(), b"1");
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn markdown_is_shown_rendered_and_other_files_as_they_are() {
        let folder = std::env::temp_dir().join(format!("spaces-readable-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        write(&folder.join("Trip notes.md"), b"# Trip\n\n- **tent**\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>\n").unwrap();
        write(&folder.join("Report.pdf"), b"%PDF").unwrap();
        let shown = readable(folder.join("Trip notes.md"));
        assert_eq!(shown.file_name().unwrap(), "Trip notes.html");
        let html = std::fs::read_to_string(&shown).unwrap();
        assert!(html.contains("<h1>Trip</h1>") && html.contains("<strong>tent</strong>") && html.contains("<td>1</td>"), "{html}");
        assert!(!html.contains("<script>"), "raw HTML in a note must not reach the preview: {html}");
        assert!(html.contains("<title>Trip notes</title>"));
        assert_eq!(readable(folder.join("Report.pdf")), folder.join("Report.pdf"));
        // Code and text become a page of escaped, monospaced text; JSON indented. `.ts` is not a video here.
        write(&folder.join("sum.ts"), b"const a = 1 < 2 && f<T>();\n").unwrap();
        let code = std::fs::read_to_string(readable(folder.join("sum.ts"))).unwrap();
        assert!(code.contains("<pre class=\"text\">const a = 1 &lt; 2 &amp;&amp; f&lt;T&gt;();") && code.contains("<title>sum.ts</title>"), "{code}");
        write(&folder.join("config.json"), br#"{"a":[1,2]}"#).unwrap();
        let json = std::fs::read_to_string(readable(folder.join("config.json"))).unwrap();
        assert!(json.contains("{\n  &quot;a&quot;") || json.contains("{\n  \"a\": [\n    1,"), "{json}");
        write(&folder.join("Makefile"), b"all:\n\tcargo build\n").unwrap();
        assert!(readable(folder.join("Makefile")).to_string_lossy().ends_with("Makefile.html"));
        // Bytes that are not text, under a text name, are left to QuickLook.
        write(&folder.join("blob.log"), b"\xff\xfe\x00\x01").unwrap();
        assert_eq!(readable(folder.join("blob.log")), folder.join("blob.log"));
        write(&folder.join("Garden.png"), b"\x89PNG").unwrap();
        assert_eq!(readable(folder.join("Garden.png")), folder.join("Garden.png"));
        // One that cannot be read is shown as it is (QuickLook says what it can).
        assert_eq!(readable(folder.join("gone.md")), folder.join("gone.md"));
        let _ = std::fs::remove_dir_all(shown.parent().unwrap());
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn what_would_run_is_not_opened() {
        assert!(runs(Path::new("/x/Install.command")));
        assert!(runs(Path::new("/x/setup.EXE")));
        assert!(runs(Path::new("/x/saver.scr")));
        assert!(!runs(Path::new("/x/report.pdf")));
        assert!(!runs(Path::new("/x/notes")));
    }
}

/// The system's dialog for choosing files. On a Mac it is a sheet of the window in front: it slides from its title bar
/// and stays on it, so a click on the window cannot put the window over the dialog and leave it waiting out of sight
/// behind (2026-11-28: "the + opens the file picker behind the window"). GPUI's own is a free panel; it is still what
/// opens when no window is in front, and on other systems.
pub fn prompt_for_paths(options: PathPromptOptions, cx: &mut App) -> impl std::future::Future<Output = Result<anyhow::Result<Option<Vec<PathBuf>>>, ()>> + use<> {
    #[cfg(target_os = "macos")]
    let sheet = sheet::pick(&options);
    #[cfg(not(target_os = "macos"))]
    let sheet: Option<sheet::Answer> = None;
    let free = sheet.is_none().then(|| cx.prompt_for_paths(options));
    async move {
        match (sheet, free) {
            (Some(sheet), _) => sheet.recv().await.map_err(drop),
            (None, Some(free)) => free.await.map_err(drop),
            (None, None) => Err(()),
        }
    }
}

#[cfg(not(target_os = "macos"))]
mod sheet {
    pub type Answer = async_channel::Receiver<anyhow::Result<Option<Vec<std::path::PathBuf>>>>;
}

#[cfg(target_os = "macos")]
mod sheet {
    // `msg_send!` of objc 0.2 names a cfg this crate does not have.
    #![allow(unexpected_cfgs)]

    use std::{cell::Cell, ffi::CStr, path::PathBuf};

    use block::ConcreteBlock;
    use gpui_kit::PathPromptOptions;
    use objc::{
        class, msg_send,
        runtime::{NO, Object, YES},
        sel, sel_impl,
    };

    pub type Answer = async_channel::Receiver<anyhow::Result<Option<Vec<PathBuf>>>>;

    /// Opens the dialog as a sheet of the key window (else the main one); none when there is no window to hang it on.
    pub fn pick(options: &PathPromptOptions) -> Option<Answer> {
        // SAFETY: AppKit on the main thread, which is where the app's own asks are answered (`follow`).
        unsafe {
            let app: *mut Object = msg_send![class!(NSApplication), sharedApplication];
            let mut window: *mut Object = msg_send![app, keyWindow];
            if window.is_null() {
                window = msg_send![app, mainWindow];
            }
            if window.is_null() {
                return None;
            }
            // A window that already shows a sheet cannot take a second one: leave it to the free panel.
            let shown: *mut Object = msg_send![window, attachedSheet];
            if !shown.is_null() {
                return None;
            }
            let panel: *mut Object = msg_send![class!(NSOpenPanel), openPanel];
            if panel.is_null() {
                return None;
            }
            let yes_no = |on: bool| if on { YES } else { NO };
            let _: () = msg_send![panel, setCanChooseFiles: yes_no(options.files)];
            let _: () = msg_send![panel, setCanChooseDirectories: yes_no(options.directories)];
            let _: () = msg_send![panel, setAllowsMultipleSelection: yes_no(options.multiple)];
            let _: () = msg_send![panel, setCanCreateDirectories: YES];
            let _: () = msg_send![panel, setResolvesAliases: NO];
            if let Some(prompt) = &options.prompt
                && let Ok(text) = std::ffi::CString::new(prompt.as_str())
            {
                let text: *mut Object = msg_send![class!(NSString), stringWithUTF8String: text.as_ptr()];
                let _: () = msg_send![panel, setPrompt: text];
            }
            let (sender, answer) = async_channel::bounded(1);
            let sender = Cell::new(Some(sender));
            let _: *mut Object = msg_send![panel, retain];
            let done = ConcreteBlock::new(move |response: isize| {
                let Some(sender) = sender.take() else { return };
                // `NSModalResponseOK`.
                let chosen = (response == 1).then(|| chosen(panel));
                let _: () = msg_send![panel, release];
                let _ = sender.try_send(Ok(chosen));
            })
            .copy();
            let _: () = msg_send![panel, beginSheetModalForWindow: window completionHandler: &*done];
            Some(answer)
        }
    }

    /// The files chosen in the panel, where they are.
    unsafe fn chosen(panel: *mut Object) -> Vec<PathBuf> {
        let urls: *mut Object = msg_send![panel, URLs];
        let count: usize = msg_send![urls, count];
        (0..count)
            .filter_map(|n| {
                let url: *mut Object = msg_send![urls, objectAtIndex: n];
                let file: bool = msg_send![url, isFileURL];
                if !file {
                    return None;
                }
                let path: *mut Object = msg_send![url, path];
                let text: *const std::os::raw::c_char = msg_send![path, UTF8String];
                (!text.is_null()).then(|| PathBuf::from(unsafe { CStr::from_ptr(text) }.to_string_lossy().into_owned()))
            })
            .collect()
    }
}
